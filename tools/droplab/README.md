# Droplab (glide planner), hosted at https://droplab.fncslab.com

Static site in `droplab/` (own Vercel project `droplab`; deploy from that folder: `npx vercel deploy --prod --scope james-projects-996f2671`).
It closes itself unless the live version (fortnite-api.com/v2/aes) is listed in `droplab/data/meta.json` and the data is under 30 days old.

## After a game update (needs the PC with the game installed)
Work folder: any temp folder with `keys.json` (https://fortnite-api.com/v2/aes) and `map.usmap` (uedb.dev mappings).
1. Parser: `tools/mapfit/cue4` (CUE4Parse clone, 858ecc7). Local patch in `ULandscapeTextureStorageProviderFactory.ReadMips`:
   `if (Ar.Game < GAME_UE6_0)` -> `if (Ar.Game < GAME_UE5_0)`, or only one terrain piece loads.
2. Paks: `C:\Program Files\Epic Games\epic\Fortnite\FortniteGame\Content\Paks` (the other `Epic Games\Fortnite` folder is stale).
3. Map codename: see the log line `Welcomed by server (Level: ...)` (this season: Delilah).
4. `tools/mapfit/terrain`: `heights "Plugins/GameFeatures/Delilah/Content/Maps/Delilah_Terrain\.umap$" heights.bin`
   and `tex FortniteGame/Content/Athena/Apollo/Maps/UI/Apollo_Terrain_Minimap mini.raw`.
5. Replays: build `worker/landings`, run each tournament replay with `GLIDE=1 GROUND=1` into `all/<name>.json`
   (about 2 s each; kill any that hangs).
6. Camera square from `<map>_Terrain_FrontEndCameraData` into `build_data.py`, then `build_data.py <work> droplab/data <build>`.
7. Re-check the movement numbers in `droplab/planner.js` against the new replays before deploying (`load_drops.py` reads them).

A new patch with the same terrain still needs steps 4-7 before its version is added to `meta.json`.

## Map pictures (sharp at every zoom)
The page shows the pyramid in `droplab/data/hd/` (2048 px overview plus 512 px tiles up to 16384 px across).
`map.jpg` (the plain game map) is only the input that `build_tiles.py` paints over.
1. `terrain ... vt .../Delilah/Landscape/Materials/VirtualTexture/SVT_Delilah_Landscape svt8.raw 0`, then turn it into RGB
   `ground.raw` (channels are Co, Cg, scale, Y: YCoCg -> RGB, gamma 1/2.2).
2. `terrain ... render heights.bin ground.raw 0 0 32 32 <raw dir> mini.raw` (about 8 minutes).
3. `python build_tiles.py <raw dir> droplab/data [preview.jpg]` (run after `build_data.py`; needs opencv). Land and
   objects come from the render; the water is painted by this script (colour from `map.jpg`, smoothed; edges from the
   rendered coastline; rivers and lakes from the map's water), fading out into the game map's sea. It replaces `hd/`.
Needs two more CUE4Parse patches in `FStaticMeshRenderData`: skip 4 bytes before the LOD list when `Ar.Game >= GAME_UE6_0`,
and catch the failing `FNaniteResources` read (return). The render mode uses `GAME_UE6_0`; the other modes do not.
Main level files only; light-effect meshes are skipped by name (`Skip` in `Render.cs`).

## Numbers measured on 43.10 / 43.11 (1,042 bus drops, 309 complete)
Bus 800 m, 53.4 m/s. Run speed 18 m/s. Dive 21-60 m/s fall. Glider 5 m/s fall. Glider pulls out from about 105 m above the
surface. After a cut: fall up to 40 m/s, forced reopen from about 22 m. Check against 309 real drops: median real time
0.75 s slower than the planner, 1.9% more than 0.5 s faster (same matches the numbers were fitted on).
