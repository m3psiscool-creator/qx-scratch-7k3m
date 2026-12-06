// Top-down pictures of the island, drawn from the game's own files: terrain (heights + ground colour), then every static
// mesh placed there, seen from straight above, with simple sun shadows.
//   terrain <Paks> <keys> <usmap> render <heights.bin> <ground.raw> <ix0> <iy0> <ix1> <iy1> <out dir> <mini.raw>
// The island is cut into 32 x 32 tiles of 6250 units starting at (-84500, -72500); tiles ix0..ix1-1, iy0..iy1-1 are drawn.
// Each <ix>_<iy>.raw is 512 x 512 x 5 bytes: red, green, blue, dry-land coverage, object coverage.
using System.Numerics;
using CUE4Parse.FileProvider;
using CUE4Parse.UE4.Assets.Exports;
using CUE4Parse.UE4.Assets.Exports.Component.SplineMesh;
using CUE4Parse.UE4.Assets.Exports.Component.StaticMesh;
using CUE4Parse.UE4.Assets.Exports.Material;
using CUE4Parse.UE4.Assets.Exports.StaticMesh;
using CUE4Parse.UE4.Assets.Exports.Texture;
using CUE4Parse.UE4.Objects.Core.Math;
using CUE4Parse.UE4.Objects.UObject;
using CUE4Parse_Conversion.Dto;
using CUE4Parse_Conversion.Options;
using CUE4Parse_Conversion.Textures;

static class Render
{
    sealed class Tex { public int W, H; public byte[] Rgba; public bool Bgr; public bool Pale; public float Mean; }

    // season 43 (Delilah): -84500, -72500, 6250 (32 x 32 tiles). Season 44 (Vega): VIEWX=-135000 VIEWY=-130000 TILE=6125 (40 x 40)
    static readonly float ViewX = float.Parse(Environment.GetEnvironmentVariable("VIEWX") ?? "-84500"), ViewY = float.Parse(Environment.GetEnvironmentVariable("VIEWY") ?? "-72500"), TileSize = float.Parse(Environment.GetEnvironmentVariable("TILE") ?? "6250");
    const int Out = 512, Super = 2, Apron = 128, Full = Out * Super + 2 * Apron;
    static readonly float Scale = TileSize / (Out * Super);   // units per drawing pixel

    // one tile being drawn, with a margin so shadows carry across its edges
    sealed class Canvas
    {
        public float X0, Y0;
        public readonly float[] Depth = new float[Full * Full];
        public readonly byte[] Image = new byte[Full * Full * 3];
        public readonly bool[] Thing = new bool[Full * Full];
        public bool Drawing;   // true while objects (not terrain) are drawn
        public Vector3 Screen(Vector3 w) => new((w.X - X0) / Scale, (w.Y - Y0) / Scale, w.Z);
    }

    static readonly ExportOptions Options = new();
    static readonly Dictionary<string, Tex> Textures = new();
    static readonly Dictionary<string, (Tex tex, bool masked)> Materials = new();
    static readonly Dictionary<string, int> Problems = new();
    static void Problem(string s) => Problems[s] = Problems.GetValueOrDefault(s) + 1;

    // a property of an object, or of the blueprint default it was made from
    static bool Find<T>(UObject o, string name, out T value)
    {
        for (int i = 0; o != null && i < 8; i++)
        {
            if (o.TryGetValue(out value, name)) return true;
            o = o.Template?.Load();
        }
        value = default; return false;
    }

    static Matrix4x4 Make(FVector t, FQuat q, FVector s) =>
        Matrix4x4.CreateScale((float)s.X, (float)s.Y, (float)s.Z)
        * Matrix4x4.CreateFromQuaternion(new Quaternion((float)q.X, (float)q.Y, (float)q.Z, (float)q.W))
        * Matrix4x4.CreateTranslation((float)t.X, (float)t.Y, (float)t.Z);

    static Matrix4x4 World(UObject c, int depth = 0)
    {
        if (!Find(c, "RelativeLocation", out FVector t)) t = new FVector(0, 0, 0);
        if (!Find(c, "RelativeRotation", out FRotator r)) r = new FRotator(0, 0, 0);
        if (!Find(c, "RelativeScale3D", out FVector s)) s = new FVector(1, 1, 1);
        var m = Make(t, r.Quaternion(), s);
        if (depth < 8 && c.TryGetValue(out FPackageIndex parent, "AttachParent") && parent.TryLoad(out UObject p)) m *= World(p, depth + 1);
        return m;
    }

    static Tex Load(UTexture t)
    {
        var key = t.GetPathName();
        if (Textures.TryGetValue(key, out var got)) return got;
        Tex made = null;
        try
        {
            var c = t.Decode(512, Options);
            if (c != null && c.Data.Length == c.Width * c.Height * 4)
                made = new Tex { W = c.Width, H = c.Height, Rgba = c.Data, Bgr = c.PixelFormat.ToString().Contains("B8G8R8") };
            else Problem("texture format " + c?.PixelFormat);
            if (made != null)
            {
                // some leaves are grey pictures that the game colours while drawing: those get their colour from the game map
                double r = 0, g = 0, b = 0; int n = 0;
                for (int i = 0; i < made.Rgba.Length; i += 4) if (made.Rgba[i + 3] >= 85) { r += made.Rgba[i]; g += made.Rgba[i + 1]; b += made.Rgba[i + 2]; n++; }
                if (n > 0)
                {
                    r /= n; g /= n; b /= n; double hi = Math.Max(r, Math.Max(g, b)), lo = Math.Min(r, Math.Min(g, b));
                    made.Mean = (float)((r + g + b) / 3); made.Pale = made.Mean > 105 && (hi - lo) / hi < .2;
                }
            }
        }
        catch (Exception e) { Problem("texture " + e.GetType().Name); }
        return Textures[key] = made;
    }

    static readonly string[] Names = { "Diffuse", "Diffuse Texture", "DiffuseTexture", "Diffuse_Texture", "BaseColor", "Base Color", "BaseColorTexture", "Albedo", "PM_Diffuse", "Texture", "ColorTexture", "Diffuse_1", "Diffuse Top", "Base_Diffuse", "Trunk_BaseColor", "Leaf_BaseColor", "Diffuse Map" };

    static (Tex, bool) Material(FPackageIndex index)
    {
        if (index == null || index.IsNull) return (null, false);
        if (!index.TryLoad(out UObject o) || o is not UMaterialInterface m) return (null, false);
        var key = m.GetPathName();
        if (Materials.TryGetValue(key, out var got)) return got;
        Tex tex = null; bool masked = false;
        try
        {
            var p = new CMaterialParams2();
            m.GetParams(p, EMaterialDepth.AllLayers);
            masked = p.BlendMode.ToString().Contains("Masked");
            // a picture that is only a stand-in (flat grey, noise, normal map) is never the colour
            bool Stand(string n) => new[] { "Default", "Noise", "Midgr", "Flat", "Black", "White", "Mask", "Normal", "Wind", "Curie", "Cloud", "crack" }.Any(w => n.Contains(w, StringComparison.OrdinalIgnoreCase)) || n.EndsWith("_N") || n.EndsWith("_S") || n.EndsWith("_M");
            UTexture pick = null;
            bool Take(string name)
            {
                if (pick == null && p.Textures.TryGetValue(name, out var u) && u.TryLoad(out UObject found) && found is UTexture t2 && !Stand(t2.Name)) pick = t2;
                return pick != null;
            }
            foreach (var n in Names.Concat(CMaterialParams2.Diffuse[0])) if (Take(n)) break;
            var like = new System.Text.RegularExpressions.Regex("(_D|_BC|_C|_BaseColor)$|Diffuse|Albedo|Base.?Colou?r", System.Text.RegularExpressions.RegexOptions.IgnoreCase);
            if (pick == null) foreach (var kv in p.Textures) if (like.IsMatch(kv.Key) && Take(kv.Key)) break;
            if (pick == null) Take("PM_Diffuse");
            if (pick != null && pick.Name.Contains("RockBase", StringComparison.OrdinalIgnoreCase)) pick = null;   // Vega rocks: the picture is a lavender stand-in, the game tints it at run time
            if (Environment.GetEnvironmentVariable("TEXLOG") == "1") Console.WriteLine("MAT " + key + " -> " + (pick?.Name ?? "none"));
            if (pick != null) tex = Load(pick); else Problem("material without a colour picture");
        }
        catch (Exception e) { Problem("material " + e.GetType().Name); }
        return Materials[key] = (tex, masked);
    }

    // one triangle in picture coordinates (x, y in pixels, z = height); the highest surface wins
    static void Triangle(Canvas cv, Vector3 a, Vector3 b, Vector3 c, Vector2 ua, Vector2 ub, Vector2 uc, Tex tex, bool masked, float light, Vector3 flat, Vector3? tint = null)
    {
        float area = (b.X - a.X) * (c.Y - a.Y) - (b.Y - a.Y) * (c.X - a.X);
        if (MathF.Abs(area) < 1e-6f) return;
        int x0 = Math.Max(0, (int)MathF.Floor(MathF.Min(a.X, MathF.Min(b.X, c.X)))), x1 = Math.Min(Full - 1, (int)MathF.Ceiling(MathF.Max(a.X, MathF.Max(b.X, c.X))));
        int y0 = Math.Max(0, (int)MathF.Floor(MathF.Min(a.Y, MathF.Min(b.Y, c.Y)))), y1 = Math.Min(Full - 1, (int)MathF.Ceiling(MathF.Max(a.Y, MathF.Max(b.Y, c.Y))));
        for (int y = y0; y <= y1; y++)
            for (int x = x0; x <= x1; x++)
            {
                float px = x + .5f, py = y + .5f;
                float wa = ((b.X - px) * (c.Y - py) - (b.Y - py) * (c.X - px)) / area;
                float wb = ((c.X - px) * (a.Y - py) - (c.Y - py) * (a.X - px)) / area;
                float wc = 1 - wa - wb;
                if (wa < -1e-4f || wb < -1e-4f || wc < -1e-4f) continue;
                float z = wa * a.Z + wb * b.Z + wc * c.Z;
                int k = y * Full + x;
                if (z <= cv.Depth[k]) continue;
                Vector3 col = flat;
                if (tex != null)
                {
                    var uv = ua * wa + ub * wb + uc * wc;
                    // smooth sampling between the four nearest texture pixels (the ground picture is coarse and looked blocky)
                    float fx = (uv.X - MathF.Floor(uv.X)) * tex.W - .5f, fy = (uv.Y - MathF.Floor(uv.Y)) * tex.H - .5f;
                    int ax = (int)MathF.Floor(fx), ay = (int)MathF.Floor(fy); float mx = fx - ax, my = fy - ay;
                    ax = (ax + tex.W) % tex.W; ay = (ay + tex.H) % tex.H;
                    int bx = (ax + 1) % tex.W, by = (ay + 1) % tex.H;
                    var sum = Vector3.Zero; float cover = 0, solid = 0;
                    void Add(int x2, int y2, float weight)
                    {
                        int q = (y2 * tex.W + x2) * 4; int alpha = tex.Rgba[q + 3];
                        cover += alpha * weight;
                        if (masked && alpha < 85) return;   // see-through pixels do not colour a leaf edge
                        solid += weight;
                        sum += (tex.Bgr ? new Vector3(tex.Rgba[q + 2], tex.Rgba[q + 1], tex.Rgba[q]) : new Vector3(tex.Rgba[q], tex.Rgba[q + 1], tex.Rgba[q + 2])) * weight;
                    }
                    Add(ax, ay, (1 - mx) * (1 - my)); Add(bx, ay, mx * (1 - my)); Add(ax, by, (1 - mx) * my); Add(bx, by, mx * my);
                    if (masked && cover < 85) continue;
                    col = sum / Math.Max(1e-4f, solid);
                }
                if (tint is { } to) col = to * Math.Clamp(tex == null ? 1 : (col.X + col.Y + col.Z) / 3 / Math.Max(1, tex.Mean), .55f, 1.35f);
                cv.Depth[k] = z; cv.Thing[k] = cv.Drawing;
                cv.Image[k * 3] = (byte)Math.Clamp(col.X * light, 0, 255);
                cv.Image[k * 3 + 1] = (byte)Math.Clamp(col.Y * light, 0, 255);
                cv.Image[k * 3 + 2] = (byte)Math.Clamp(col.Z * light, 0, 255);
            }
    }

    static readonly Vector3 Sun = Vector3.Normalize(new Vector3(-.45f, -.55f, .72f));
    static float Light(Vector3 a, Vector3 b, Vector3 c)
    {
        var n = Vector3.Cross(b - a, c - a);
        if (n.LengthSquared() < 1e-8f) return 1;
        n = Vector3.Normalize(n); if (n.Z < 0) n = -n;
        return .55f + .62f * MathF.Max(0, Vector3.Dot(n, Sun));
    }

    sealed class Patch { public Vector2 Min, Max; public Vector3[] P; public Vector2[] U; }

    static List<Patch> Terrain(string heights)
    {
        var all = new List<Patch>();
        using var r = new BinaryReader(File.OpenRead(heights));
        while (r.BaseStream.Position < r.BaseStream.Length)
        {
            double ox = r.ReadDouble(), oy = r.ReadDouble(), oz = r.ReadDouble(), sx = r.ReadDouble(), sy = r.ReadDouble(), sz = r.ReadDouble();
            int q = r.ReadInt32(), n = q + 1;
            var h = new ushort[n * n]; for (int i = 0; i < h.Length; i++) h[i] = r.ReadUInt16();
            Vector3 V(int x, int y) => new((float)(ox + x * sx), (float)(oy + y * sy), (float)(oz + (h[y * n + x] - 32768) / 128.0 * sz));
            var p = new List<Vector3>(q * q * 6);
            for (int y = 0; y < q; y++)
                for (int x = 0; x < q; x++) { p.Add(V(x, y)); p.Add(V(x + 1, y)); p.Add(V(x + 1, y + 1)); p.Add(V(x, y)); p.Add(V(x + 1, y + 1)); p.Add(V(x, y + 1)); }
            all.Add(new Patch
            {
                P = p.ToArray(), Min = new((float)ox, (float)oy), Max = new((float)(ox + q * sx), (float)(oy + q * sy)),
                U = p.Select(v => new Vector2((v.X + 131072) / 262144f, (v.Y + 131072) / 262144f)).ToArray(),
            });
        }
        return all;
    }

    sealed class Model
    {
        public Vector3[] P; public Vector2[] U; public uint[] Indices; public Vector3 Min, Max;
        public (int material, int first, int faces)[] Sections; public FPackageIndex[] Own;
    }
    sealed class Item { public Model Model; public Matrix4x4 World; public (Tex tex, bool masked)[] Skins; public Vector2 Min, Max; public Vector3 MapColour; }

    static Model Build(UStaticMesh mesh, USplineMeshComponent spline)
    {
        try
        {
            var dto = new StaticMeshDto(mesh, Options, spline);
            var lod = dto.LODs.FirstOrDefault(l => !l.IsNanite) ?? dto.LODs.FirstOrDefault();
            if (lod == null || lod.Vertices.Length == 0) { Problem("mesh without geometry"); return null; }
            var m = new Model
            {
                P = lod.Vertices.Select(v => new Vector3((float)v.Position.X, (float)v.Position.Y, (float)v.Position.Z)).ToArray(),
                U = lod.Vertices.Select(v => new Vector2(v.Uv.U, v.Uv.V)).ToArray(),
                Indices = lod.Indices, Sections = lod.Sections.Select(s => (s.MaterialIndex, s.FirstIndex, s.NumFaces)).ToArray(),
                Own = dto.Materials.Select(x => x.Material).ToArray(),
            };
            m.Min = m.P.Aggregate(Vector3.Min); m.Max = m.P.Aggregate(Vector3.Max);
            return m;
        }
        catch (Exception e) { Problem("mesh " + e.GetType().Name + " " + e.Message.Split('\n')[0]); return null; }
    }

    static readonly string[] Skip = { "HLOD", "Collision", "Volume", "Blocker", "SkySphere", "Skybox", "LightShaft", "Fog", "Cloud", "VFX", "WaterPlane", "SafeZone", "LightCone", "InvertedFaces", "Decal", "1cmCube", "LightBeam", "GodRay", "ProjectionCube", "Tessallated_Disc", "WaterfallSkirt" };

    // the colour the game's own map shows at a place (2048 x 2048 RGBA, camera square from the map's camera data)
    static byte[] GameMap;
    static Vector3 MapColour(float x, float y)
    {
        int u = (int)(((x - 8500) / 299926f + .5f) * 2048), v = (int)(((y - 508) / 299926f + .5f) * 2048);
        var sum = Vector3.Zero; int n = 0;
        for (int dy = -2; dy <= 2; dy++)
            for (int dx = -2; dx <= 2; dx++)
            {
                int a = u + dx, b = v + dy; if (a < 0 || b < 0 || a >= 2048 || b >= 2048) continue;
                int k = (b * 2048 + a) * 4; var c = new Vector3(GameMap[k], GameMap[k + 1], GameMap[k + 2]);
                if (c.X + c.Y + c.Z < 150) continue;   // outlines
                sum += c; n++;
            }
        return n == 0 ? new Vector3(120, 130, 100) : sum / n * .86f;
    }

    static List<Item> Collect(DefaultFileProvider provider, float x0, float y0, float x1, float y1)
    {
        var extra = Environment.GetEnvironmentVariable("EXTRA");   // regex for more level folders
        var cells = provider.Files.Keys.Where(k => k.EndsWith(".umap") && (k.Contains(Environment.GetEnvironmentVariable("CELLS") ?? "Delilah/Content/Maps/Delilah_Terrain/_Generated_/")
            || (extra != null && System.Text.RegularExpressions.Regex.IsMatch(k, extra)))).Distinct().OrderBy(k => k).ToList();
        var items = new List<Item>(); var models = new Dictionary<string, Model>(); int done = 0;
        foreach (var cell in cells)
        {
            if (++done % 80 == 0) Console.WriteLine($"... {done}/{cells.Count} level files, {items.Count} objects");
            try
            {
                foreach (var export in provider.LoadPackage(cell).ExportsLazy)
                {
                    try
                    {
                        if (export.Value is not UStaticMeshComponent c) continue;
                        if (Find(c, "bHiddenInGame", out bool hidden) && hidden) continue;
                        if (Find(c, "bVisible", out bool visible) && !visible) continue;
                        var world = World(c);
                        var instances = (c as UInstancedStaticMeshComponent)?.PerInstanceSMData;
                        var worlds = instances == null ? new List<Matrix4x4> { world }
                            : instances.Select(i => Make(i.TransformData.Translation, i.TransformData.Rotation, i.TransformData.Scale3D) * world).ToList();
                        // quick rejection before anything is loaded: no mesh reaches further than this from its origin
                        if (c is not USplineMeshComponent) worlds.RemoveAll(w => w.M41 < x0 - 30000 || w.M41 > x1 + 30000 || w.M42 < y0 - 30000 || w.M42 > y1 + 30000);
                        if (worlds.Count == 0) continue;
                        if (!Find(c, "StaticMesh", out FPackageIndex mi) || !mi.TryLoad(out UObject mo) || mo is not UStaticMesh mesh) { Problem("component without mesh"); continue; }
                        var name = mesh.Name;
                        if (Skip.Any(w => name.Contains(w, StringComparison.OrdinalIgnoreCase))) continue;
                        Model model;
                        if (c is USplineMeshComponent spline) model = Build(mesh, spline);
                        else if (!models.TryGetValue(mesh.GetPathName(), out model)) models[mesh.GetPathName()] = model = Build(mesh, null);
                        if (model == null) continue;
                        Find(c, "OverrideMaterials", out FPackageIndex[] overrides);
                        UTexture swap = null;
                        var owner = c.Outer?.Object?.Value;
                        if (owner != null && Find(owner, "TextureData", out FPackageIndex data) && data != null && data.TryLoad(out UObject td)
                            && Find(td, "Diffuse", out FPackageIndex d) && d.TryLoad(out UObject dt) && dt is UTexture st) swap = st;
                        (Tex, bool)[] skins = null;
                        foreach (var w in worlds)
                        {
                            var min = new Vector3(float.MaxValue); var max = new Vector3(float.MinValue);
                            for (int k = 0; k < 8; k++)
                            {
                                var corner = Vector3.Transform(new Vector3((k & 1) == 0 ? model.Min.X : model.Max.X, (k & 2) == 0 ? model.Min.Y : model.Max.Y, (k & 4) == 0 ? model.Min.Z : model.Max.Z), w);
                                min = Vector3.Min(min, corner); max = Vector3.Max(max, corner);
                            }
                            // outside the area, far up in the sky, or bigger than anything real
                            if (max.X < x0 || min.X > x1 || max.Y < y0 || min.Y > y1 || min.Z > 25000 || max.X - min.X > 40000 || max.Y - min.Y > 40000) continue;
                            skins ??= model.Sections.Select(s =>
                            {
                                var mat = overrides != null && s.material >= 0 && s.material < overrides.Length && overrides[s.material] is { IsNull: false } o ? overrides[s.material]
                                    : s.material >= 0 && s.material < model.Own.Length ? model.Own[s.material] : null;
                                var (tex, masked) = Material(mat);
                                if (swap != null && s.material == 0) tex = Load(swap) ?? tex;
                                return (tex, masked);
                            }).ToArray();
                            if (Environment.GetEnvironmentVariable("NAMES") == "1" && max.X - min.X > 900 && max.Y - min.Y > 900 && skins.All(k => k.Item1 == null))
                                Console.WriteLine($"PLAIN {mesh.GetPathName()} size {max.X - min.X:0}x{max.Y - min.Y:0} at {(min.X + max.X) / 2:0},{(min.Y + max.Y) / 2:0} mats {string.Join(";", model.Sections.Select(q => (overrides != null && q.material >= 0 && q.material < overrides.Length && overrides[q.material] is { IsNull: false } o2 ? o2.Name : q.material >= 0 && q.material < model.Own.Length ? model.Own[q.material]?.Name : "none")))}");
                            items.Add(new Item { Model = model, World = w, Skins = skins, Min = new(min.X, min.Y), Max = new(max.X, max.Y), MapColour = MapColour((min.X + max.X) / 2, (min.Y + max.Y) / 2) });
                        }
                    }
                    catch (Exception e) { Problem("component " + e.GetType().Name + " " + e.Message.Split('\n')[0]); }
                }
            }
            catch (Exception e) { Problem("level " + e.GetType().Name + " " + e.Message.Split('\n')[0]); }
        }
        Console.WriteLine($"level files {cells.Count}, objects {items.Count}, mesh types {models.Count}, textures {Textures.Count}");
        return items;
    }

    static byte[] Draw(Canvas cv, List<Patch> terrain, Tex ground, List<Item> items)
    {
        Array.Fill(cv.Depth, float.MinValue); Array.Clear(cv.Image); Array.Clear(cv.Thing); cv.Drawing = false;
        float x1 = cv.X0 + Full * Scale, y1 = cv.Y0 + Full * Scale;
        foreach (var t in terrain)
        {
            if (t.Min.X > x1 || t.Min.Y > y1 || t.Max.X < cv.X0 || t.Max.Y < cv.Y0) continue;
            for (int i = 0; i < t.P.Length; i += 3)
                Triangle(cv, cv.Screen(t.P[i]), cv.Screen(t.P[i + 1]), cv.Screen(t.P[i + 2]), t.U[i], t.U[i + 1], t.U[i + 2], ground, false, Light(t.P[i], t.P[i + 1], t.P[i + 2]), default);
        }
        var height = (float[])cv.Depth.Clone();   // terrain only: decides what counts as dry land
        cv.Drawing = true;
        foreach (var it in items)
        {
            var m = it.Model; var p = new Vector3[m.P.Length];
            for (int i = 0; i < p.Length; i++) p[i] = Vector3.Transform(m.P[i], it.World);
            for (int s = 0; s < m.Sections.Length; s++)
            {
                var (_, first, faces) = m.Sections[s]; var (tex, masked) = it.Skins[s];
                for (int f = 0; f < faces; f++)
                {
                    int i = first + f * 3; if (i + 2 >= m.Indices.Length) break;
                    uint a = m.Indices[i], b = m.Indices[i + 1], c = m.Indices[i + 2];
                    Triangle(cv, cv.Screen(p[a]), cv.Screen(p[b]), cv.Screen(p[c]), m.U[a], m.U[b], m.U[c], tex, masked, Light(p[a], p[b], p[c]), new Vector3(150, 145, 140), tex == null || (masked && tex.Pale) ? it.MapColour : null);
                }
            }
        }
        // sun shadows and darker foot lines, then halve the size
        var result = new byte[Out * Out * 5];
        var toward = Vector2.Normalize(new Vector2(Sun.X, Sun.Y)); float rise = Sun.Z / new Vector2(Sun.X, Sun.Y).Length();
        for (int oy = 0; oy < Out; oy++)
            for (int ox = 0; ox < Out; ox++)
            {
                float r = 0, g = 0, b = 0, land = 0, thing = 0;
                for (int sy = 0; sy < Super; sy++)
                    for (int sx = 0; sx < Super; sx++)
                    {
                        int x = Apron + ox * Super + sx, y = Apron + oy * Super + sy, k = y * Full + x;
                        float z = Math.Max(cv.Depth[k], -400), shade = 1;
                        for (int step = 3; step < Apron - 2; step += 1 + step / 12)
                        {
                            int qx = x + (int)(toward.X * step), qy = y + (int)(toward.Y * step);
                            if (cv.Depth[qy * Full + qx] > z + step * Scale * rise + 30) { shade = .74f; break; }
                        }
                        float higher = Math.Max(Math.Max(cv.Depth[k - 2], cv.Depth[k + 2]), Math.Max(cv.Depth[k - 2 * Full], cv.Depth[k + 2 * Full]));
                        if (higher - z > 90) shade *= .74f;
                        var col = new Vector3(cv.Image[k * 3], cv.Image[k * 3 + 1], cv.Image[k * 3 + 2]) * shade * 1.22f;
                        float grey = (col.X + col.Y + col.Z) / 3; col = new Vector3(grey) + (col - new Vector3(grey)) * 1.2f;
                        float dry = height[k] == float.MinValue ? 0 : Math.Clamp((height[k] + 130) / 120, 0, 1);
                        bool above = cv.Thing[k] && cv.Depth[k] > 10;
                        if (!above && dry < 1) col = Vector3.Lerp(new Vector3(40, 170, 195), col, .35f + .65f * dry);   // shallow water
                        r += col.X; g += col.Y; b += col.Z; land += dry; thing += above ? 1 : 0;
                    }
                int n = Super * Super, o = (oy * Out + ox) * 5;
                result[o] = (byte)Math.Clamp(r / n, 0, 255); result[o + 1] = (byte)Math.Clamp(g / n, 0, 255); result[o + 2] = (byte)Math.Clamp(b / n, 0, 255);
                result[o + 3] = (byte)(255 * land / n); result[o + 4] = (byte)(255 * thing / n);
            }
        return result;
    }

    public static void Run(DefaultFileProvider provider, string[] args)
    {
        var colour = File.ReadAllBytes(args[5]);   // RGB, square, covering -131072..131072
        int size = (int)Math.Sqrt(colour.Length / 3);
        var ground = new Tex { W = size, H = size, Rgba = new byte[size * size * 4] };
        for (int i = 0; i < size * size; i++) { ground.Rgba[i * 4] = colour[i * 3]; ground.Rgba[i * 4 + 1] = colour[i * 3 + 1]; ground.Rgba[i * 4 + 2] = colour[i * 3 + 2]; ground.Rgba[i * 4 + 3] = 255; }
        int ix0 = int.Parse(args[6]), iy0 = int.Parse(args[7]), ix1 = int.Parse(args[8]), iy1 = int.Parse(args[9]); var dir = args[10];
        Directory.CreateDirectory(dir);
        float margin = Apron * Scale;
        GameMap = File.ReadAllBytes(args[11]);
        var items = Collect(provider, ViewX + ix0 * TileSize - margin, ViewY + iy0 * TileSize - margin, ViewX + ix1 * TileSize + margin, ViewY + iy1 * TileSize + margin);
        foreach (var kv in Problems.OrderByDescending(k => k.Value).Take(15)) Console.WriteLine(kv.Value + "x " + kv.Key);
        var terrain = Terrain(args[4]);
        var tiles = (from y in Enumerable.Range(iy0, iy1 - iy0) from x in Enumerable.Range(ix0, ix1 - ix0) select (x, y)).ToList();
        int made = 0, empty = 0;
        Parallel.ForEach(tiles, new ParallelOptions { MaxDegreeOfParallelism = 6 }, () => new Canvas(), (t, _, cv) =>
        {
            cv.X0 = ViewX + t.x * TileSize - margin; cv.Y0 = ViewY + t.y * TileSize - margin;
            float x1 = cv.X0 + Full * Scale, y1 = cv.Y0 + Full * Scale;
            var here = items.Where(i => i.Max.X >= cv.X0 && i.Min.X <= x1 && i.Max.Y >= cv.Y0 && i.Min.Y <= y1).ToList();
            var picture = Draw(cv, terrain, ground, here);
            bool anything = false; for (int i = 0; i < picture.Length && !anything; i += 5) anything = picture[i + 3] > 20 || picture[i + 4] > 20;
            if (anything) File.WriteAllBytes(Path.Combine(dir, $"{t.x}_{t.y}.raw"), picture); else Interlocked.Increment(ref empty);
            var n = Interlocked.Increment(ref made);
            if (n % 40 == 0) Console.WriteLine($"... drew {n}/{tiles.Count}");
            return cv;
        }, _ => { });
        Console.WriteLine($"tiles {tiles.Count}, with land {tiles.Count - empty}");
    }
}
