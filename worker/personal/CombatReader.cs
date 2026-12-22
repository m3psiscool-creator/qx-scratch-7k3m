using FortniteReplayReader;
using FortniteReplayReader.Models;
using FortniteReplayReader.Models.NetFieldExports;
using FortniteReplayReader.Models.NetFieldExports.RPC;
using Unreal.Core;
using Unreal.Core.Contracts;
using Unreal.Core.Models.Enums;

sealed class CombatReader : ReplayReader
{
    private float replayTime;
    private readonly List<double> clockOffsets = new();
    private readonly Dictionary<uint, uint> pawnStates = new();
    private readonly Dictionary<uint, int> statePlayers = new();
    private readonly List<Hit> hits = new();

    private readonly record struct Hit(float Time, uint Source, uint Target, float Damage);
    public sealed record Combat(double? dealt, double? taken, double? ratio);

    public CombatReader() : base(parseMode: ParseMode.Full) { }

    public override void ReadDemoFrameIntoPlaybackPackets(FArchive archive)
    {
        var start = archive.Position;
        if (archive.NetworkVersion >= NetworkVersionHistory.HISTORY_MULTIPLE_LEVELS)
            archive.ReadInt32();
        replayTime = archive.ReadSingle();
        archive.Seek(start, SeekOrigin.Begin);
        base.ReadDemoFrameIntoPlaybackPackets(archive);
    }

    protected override void OnExportRead(uint channel, INetFieldExportGroup? group)
    {
        if (group is GameState state)
        {
            double? worldTime = state.ReplicatedWorldTimeSecondsDouble ?? state.ReplicatedWorldTimeSeconds;
            if (worldTime > 0 && clockOffsets.Count < 4096)
                clockOffsets.Add(worldTime.Value - replayTime);
        }
        if (Channels[channel]?.Actor?.ActorNetGUID?.Value is > 0 and var actor)
        {
            switch (group)
            {
                case PlayerPawn { PlayerState: > 0 } pawn:
                    pawnStates[actor] = pawn.PlayerState.Value;
                    break;
                case FortPlayerState player when ((int?)player.PlayerId ?? player.PlayerID) is > 0 and var id:
                    statePlayers[actor] = id;
                    break;
                case BatchedDamageCues { HitActor: > 0, Magnitude: > 0 } cue
                    when cue.HitActor.Value != actor && float.IsFinite(cue.Magnitude.Value):
                    hits.Add(new Hit(replayTime, actor, cue.HitActor.Value, cue.Magnitude.Value));
                    break;
            }
        }
        base.OnExportRead(channel, group);
    }

    public Dictionary<int, Combat> PlayerCombat(FortniteReplay replay)
    {
        // HUD cues also include warm-up hits and damage to objects. Start after
        // the battle bus and only credit hits between identified player pawns.
        var startWorld = replay.PlayerData
            .Select(p => p.Locations.FirstOrDefault(x => x.bIsSkydivingFromBus == true))
            .Select(p => p?.ReplicatedWorldTimeSecondsDouble ?? p?.ReplicatedWorldTimeSeconds ?? 0)
            .Where(t => t > 0 && double.IsFinite(t)).DefaultIfEmpty().Min();
        if (startWorld <= 0 || clockOffsets.Count == 0)
            return new();
        clockOffsets.Sort();
        var start = startWorld - clockOffsets[clockOffsets.Count / 2];
        if (start < -2 || start > replay.Info.LengthInMs / 1000.0)
            return new();
        var pawns = pawnStates.Where(p => statePlayers.ContainsKey(p.Value))
            .ToDictionary(p => p.Key, p => statePlayers[p.Value]);
        var totals = new Dictionary<int, (double Dealt, double Taken)>();
        var teams = replay.PlayerData.Where(p => p.Id.HasValue && p.TeamIndex is > 0)
            .GroupBy(p => p.Id!.Value).ToDictionary(g => g.Key, g => g.Last().TeamIndex!.Value);
        foreach (var hit in hits)
        {
            if (hit.Time < start || !pawns.TryGetValue(hit.Source, out var source) ||
                !pawns.TryGetValue(hit.Target, out var target) || source == target ||
                (teams.TryGetValue(source, out var team) && teams.GetValueOrDefault(target) == team))
                continue;
            var attacker = totals.GetValueOrDefault(source);
            var victim = totals.GetValueOrDefault(target);
            totals[source] = (attacker.Dealt + hit.Damage, attacker.Taken);
            totals[target] = (victim.Dealt, victim.Taken + hit.Damage);
        }
        return totals.ToDictionary(p => p.Key, p => new Combat(
            p.Value.Dealt > 0 ? Math.Round(p.Value.Dealt) : null,
            p.Value.Taken > 0 ? Math.Round(p.Value.Taken) : null,
            p.Value.Dealt > 0 && p.Value.Taken > 0 ? Math.Round(p.Value.Dealt / p.Value.Taken, 2) : null));
    }
}
