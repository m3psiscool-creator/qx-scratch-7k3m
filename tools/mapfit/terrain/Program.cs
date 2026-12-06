// Reads a Battle Royale map's levels from the installed game.
//   terrain <Paks dir> <keys.json> <usmap> scan <level path regex> [max]     -> export types per package, stops after landscape is found
//   terrain <Paks dir> <keys.json> <usmap> actors <level path regex> <export type regex> <out.tsv>  -> one line per matching actor: type, name, world x y z (level file, then the actor)
//   terrain <Paks dir> <keys.json> <usmap> heights <level path regex> <out>  -> every landscape component's heights:
//       double origin x,y,z, scale x,y,z, int32 quads, then (quads+1)^2 uint16 height values; world = origin + (vx*sx, vy*sy, (h-32768)/128*sz)
using CUE4Parse.Encryption.Aes;
using CUE4Parse.FileProvider;
using CUE4Parse.MappingsProvider.Usmap;
using CUE4Parse.UE4.Objects.Core.Misc;
using CUE4Parse.UE4.Versions;
using CUE4Parse.UE4.Assets.Exports;
using CUE4Parse.UE4.Assets.Exports.Texture;
using CUE4Parse.UE4.Objects.Core.Math;
using CUE4Parse.UE4.Objects.UObject;
using System.Text.Json;

if (Environment.GetEnvironmentVariable("DBG") == "1") Serilog.Log.Logger = new Serilog.LoggerConfiguration().WriteTo.Sink(new PrintSink()).CreateLogger();
var paks = args[0]; var keys = args[1]; var usmap = args[2]; var mode = args[3];
var provider = new DefaultFileProvider(paks, SearchOption.TopDirectoryOnly, new VersionContainer(mode == "render" ? Enum.Parse<EGame>(Environment.GetEnvironmentVariable("UEVER") ?? "GAME_UE6_0") : EGame.GAME_UE5_LATEST));
provider.MappingsContainer = new FileUsmapTypeMappingsProvider(usmap);
provider.Initialize();
var j = JsonDocument.Parse(File.ReadAllText(keys)).RootElement.GetProperty("data");
provider.SubmitKey(new FGuid(), new FAesKey(j.GetProperty("mainKey").GetString()));
foreach (var d in j.GetProperty("dynamicKeys").EnumerateArray()) { try { provider.SubmitKey(new FGuid(d.GetProperty("pakGuid").GetString()), new FAesKey(d.GetProperty("key").GetString())); } catch {} }
Console.WriteLine("files " + provider.Files.Count);
if (mode == "tex")   // tex <package path without extension> <out file>: the picture as raw pixels, size and format on stdout
{
    var t = provider.LoadPackage(args[4]).GetExports().OfType<UTexture2D>().First();
    var m0 = t.GetFirstMip();
    CUE4Parse_Conversion.Textures.TextureDecoder.DecodeBytes(m0.BulkData.Data, m0.SizeX, m0.SizeY, 1, PixelFormatUtils.PixelFormats[t.Format], false, out var data, out var colorType);
    File.WriteAllBytes(args[5], data);
    Console.WriteLine($"{m0.SizeX} {m0.SizeY} {t.Format} -> {colorType} {data.Length}");
    return;
}
if (mode == "vt")   // vt <package path> <out file> <mip>: first layer of a virtual texture (terrain colour) as raw pixels
{
    var v = provider.LoadPackage(args[4]).GetExports().OfType<UTexture>().First();
    var data0 = v.PlatformData.VTData!;
    typeof(CUE4Parse.UE4.Assets.Exports.Texture.FVirtualTextureBuiltData).GetField("NumLayers")!.SetValue(data0, 1u);   // other layers would overwrite the colour
    var c = CUE4Parse_Conversion.Textures.TextureDecoder.DecodeMip(v, int.Parse(args[6]), new CUE4Parse_Conversion.Options.ExportOptions())!;
    File.WriteAllBytes(args[5], c.Data);
    Console.WriteLine($"{c.Width} {c.Height} {c.PixelFormat} {c.Data.Length}");
    return;
}
if (mode == "dump")   // dump <package path without extension>: every export as JSON
{
    var pk = provider.LoadPackage(args[4]);
    Console.WriteLine(Newtonsoft.Json.JsonConvert.SerializeObject(pk.GetExports(), Newtonsoft.Json.Formatting.Indented));
    return;
}
if (mode == "ls")   // ls <regex>: every file whose path matches
{
    var rxl = new System.Text.RegularExpressions.Regex(args[4], System.Text.RegularExpressions.RegexOptions.IgnoreCase);
    foreach (var k in provider.Files.Keys.Where(k => rxl.IsMatch(k)).OrderBy(k => k).Take(int.Parse(Environment.GetEnvironmentVariable("LSMAX") ?? "300"))) Console.WriteLine(k);
    return;
}
if (mode == "render") { Render.Run(provider, args); return; }
if (mode == "actors")
{
    var lrx = new System.Text.RegularExpressions.Regex(args[4]); var trx = new System.Text.RegularExpressions.Regex(args[5], System.Text.RegularExpressions.RegexOptions.IgnoreCase);
    var levels = provider.Files.Keys.Where(k => k.EndsWith(".umap") && lrx.IsMatch(k)).Distinct().OrderBy(k => k).ToList();
    Console.WriteLine("levels " + levels.Count);
    using var o = new StreamWriter(args[6]); int n2 = 0, fails = 0, hits = 0;
    foreach (var f in levels)
    {
        try
        {
            foreach (var e in provider.LoadPackage(f).GetExports())
            {
                if (!trx.IsMatch(e.ExportType)) continue;
                var root = e.GetOrDefault<UObject>("RootComponent");
                var loc = root?.GetOrDefault("RelativeLocation", new FVector(double.NaN, 0, 0)) ?? new FVector(double.NaN, 0, 0);
                o.WriteLine(string.Join("	", e.ExportType, e.Name, loc.X.ToString("F0"), loc.Y.ToString("F0"), loc.Z.ToString("F0"), f.Substring(f.LastIndexOf('/') + 1)));
                hits++;
            }
        }
        catch (Exception ex) { if (fails++ < 5) Console.WriteLine("fail " + f + " " + ex.Message.Split((char)10)[0]); }
        if (++n2 % 200 == 0) Console.WriteLine("... " + n2 + " hits " + hits);
    }
    Console.WriteLine($"done {n2} levels, {hits} actors, {fails} failed");
    return;
}
var rx = new System.Text.RegularExpressions.Regex(args[4]);
var list = provider.Files.Keys.Where(k => k.EndsWith(".umap") && rx.IsMatch(k)).Distinct().OrderBy(k => k).Take(mode == "scan" && args.Length > 5 ? int.Parse(args[5]) : 100000).ToList();
Console.WriteLine("levels " + list.Count);
if (mode == "heights")
{
    using var w = new BinaryWriter(File.Create(args[5]));
    int done = 0, bad = 0;
    foreach (var f in list)
    {
        var all = provider.LoadPackage(f).GetExports().ToList();
        var factories = all.OfType<CUE4Parse.UE4.Assets.Exports.Component.Landscape.ULandscapeTextureStorageProviderFactory>().ToList();
        Console.WriteLine($"factories {factories.Count} with data {factories.Count(x => x.Mips != null)}");
        foreach (var c in all.Where(e => e.ExportType == "LandscapeComponent"))
        {
            try
            {
                int quads = c.GetOrDefault("ComponentSizeQuads", 0), sub = c.GetOrDefault("SubsectionSizeQuads", 0);
                var bias = c.GetOrDefault("HeightmapScaleBias", new FVector4(0, 0, 0, 0));
                var tex = c.GetOrDefault<UTexture2D>("HeightmapTexture");
                // the heights are stored by the texture's own data provider; match it by owner, because every provider has the same name
                var pf = factories.Single(x => x.Outer?.Name == tex.Name && ReferenceEquals(x.Outer?.Object?.Value?.Outer?.Name, null) == false && x.Outer.Object.Value.Outer.Name == tex.Outer.Name);
                var m = pf.Mips[0];
                var px = new byte[m.SizeX * m.SizeY * 4];   // BGRA: height = R * 256 + G
                pf.DecompressMip(m.BulkData.Data, m.BulkData.Data.Length, px, px.Length, 0);
                int tw = m.SizeX, th = m.SizeY, ox = (int)Math.Round(tw * bias.Z), oy = (int)Math.Round(th * bias.W);
                // transform: walk the attach chain (landscapes are not rotated)
                var chain = new List<(FVector loc, FVector scale, FRotator rot)>();
                for (UObject o = c; o != null; o = o.GetOrDefault<UObject>("AttachParent"))
                    chain.Add((o.GetOrDefault("RelativeLocation", new FVector(0, 0, 0)), o.GetOrDefault("RelativeScale3D", new FVector(1, 1, 1)), o.GetOrDefault("RelativeRotation", new FRotator(0, 0, 0))));
                double X = 0, Y = 0, Z = 0, SX = 1, SY = 1, SZ = 1;
                foreach (var t in chain)
                {
                    if (Math.Abs(t.rot.Yaw) > 0.01 || Math.Abs(t.rot.Pitch) > 0.01 || Math.Abs(t.rot.Roll) > 0.01) throw new Exception("rotated landscape " + t.rot);
                    X = X * t.scale.X + t.loc.X; Y = Y * t.scale.Y + t.loc.Y; Z = Z * t.scale.Z + t.loc.Z;
                    SX *= t.scale.X; SY *= t.scale.Y; SZ *= t.scale.Z;
                }
                var h = new ushort[(quads + 1) * (quads + 1)];
                int ns = c.GetOrDefault("NumSubsections", 1);
                for (int vy = 0; vy <= quads; vy++)
                    for (int vx = 0; vx <= quads; vx++)
                    {
                        int qx = Math.Min(vx / sub, ns - 1), qy = Math.Min(vy / sub, ns - 1);
                        int tx = ox + qx * (sub + 1) + (vx - qx * sub), ty = oy + qy * (sub + 1) + (vy - qy * sub);
                        int i = (ty * tw + tx) * 4;
                        h[vy * (quads + 1) + vx] = (ushort)(px[i + 2] * 256 + px[i + 1]);
                    }
                if (done == 0) Console.WriteLine($"first: quads {quads} sub {sub}x{ns} tex {tw}x{th} origin {X},{Y},{Z} scale {SX},{SY},{SZ}");
                w.Write(X); w.Write(Y); w.Write(Z); w.Write(SX); w.Write(SY); w.Write(SZ); w.Write(quads);
                foreach (var v in h) w.Write(v);
                done++;
            }
            catch (Exception e) { if (bad++ < 5) Console.WriteLine("component failed: " + c.Name + " " + e.Message); }
        }
    }
    Console.WriteLine($"components {done} failed {bad}");
    return;
}
var tally = new Dictionary<string, int>();
int found = 0, n = 0;
foreach (var f in list)
{
    try
    {
        var ex = provider.LoadPackage(f).GetExports().ToList();
        n++;
        foreach (var e in ex) tally[e.ExportType] = tally.GetValueOrDefault(e.ExportType) + 1;
        var land = ex.Count(e => e.ExportType.Contains("Landscape") || e.ExportType.Contains("MeshTerrain"));
        if (land > 0) { Console.WriteLine($"HIT {f} {land} " + string.Join(",", ex.Where(e => e.ExportType.Contains("Landscape") || e.ExportType.Contains("Terrain")).Select(e => e.ExportType).Distinct())); found++; }
        if (n % 25 == 0) Console.WriteLine("... " + n);
    }
    catch (Exception e) { Console.WriteLine("fail " + f + " " + e.Message.Split('\n')[0] + (Environment.GetEnvironmentVariable("STACK") == "1" ? "\n" + e.StackTrace : "")); }
    if (found >= 3) break;
}
Console.WriteLine("packages " + n);
foreach (var kv in tally.OrderByDescending(k => k.Value).Take(40)) Console.WriteLine(kv.Value + " " + kv.Key);

class PrintSink : Serilog.Core.ILogEventSink
{
    int n;
    public void Emit(Serilog.Events.LogEvent e) { if (e.Level >= Serilog.Events.LogEventLevel.Warning && (e.RenderMessage() + e.Exception).Contains(Environment.GetEnvironmentVariable("LOGFILTER") ?? "Landscape") && n++ < 2) Console.WriteLine("LOG " + e.RenderMessage() + " " + e.Exception); }
}
