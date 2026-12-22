using System.Text.Json;
using FortniteReplayReader.Models;

try
{
    var reader = new CombatReader();
    var replay = reader.ReadReplay(args.Single());
    if (replay.Info.IsLive) throw new InvalidDataException();
    var game = replay.GameData;
    var owner = replay.PlayerData.FirstOrDefault(p => p.IsReplayOwner);
    var stats = replay.Stats;
    if (stats == null && owner?.Kills == null && owner?.Placement == null)
        throw new InvalidDataException();

    var playlist = game.CurrentPlaylist ?? "";
    var respawns = playlist.Contains("reload", StringComparison.OrdinalIgnoreCase) ||
        playlist.Contains("respawn", StringComparison.OrdinalIgnoreCase);
    var rebootedIds = replay.KillFeed.Where(k => k.IsRevived && k.PlayerId.HasValue)
        .Select(k => k.PlayerId).ToHashSet();

    // Bus exit and elimination use the same world clock. Respawns and
    // reboots leave gaps in that interval, so don't report it for those games.
    double? TimeAlive(PlayerData? player)
    {
        if (player == null || respawns || player.RebootCounter.GetValueOrDefault() > 0 ||
            rebootedIds.Contains(player.Id))
            return null;
        var exit = player.Locations.FirstOrDefault(p => p.bIsSkydivingFromBus == true);
        double? start = exit?.ReplicatedWorldTimeSecondsDouble ?? exit?.ReplicatedWorldTimeSeconds;
        double? end = player.DeathTimeDouble ?? player.DeathTime;
        if (player.Placement == 1 && end is null or <= 0) end = game.MatchEndTime;
        double? seconds = end - start;
        return start > 0 && seconds >= 0 && seconds <= replay.Info.LengthInMs / 1000.0
            ? Math.Round(seconds.Value) : null;
    }

    static DateTime? Utc(DateTime? value)
    {
        if (value is not DateTime timestamp || timestamp.Year < 2017) return null;
        return timestamp.Kind == DateTimeKind.Unspecified
            ? DateTime.SpecifyKind(timestamp, DateTimeKind.Utc) : timestamp.ToUniversalTime();
    }

    var damage = stats?.DamageToPlayers;
    var taken = stats?.DamageTaken;
    var accuracy = stats?.Accuracy;
    var team = owner?.TeamIndex == null ? Array.Empty<PlayerData>() :
        replay.PlayerData.Where(p => !p.IsBot && p.TeamIndex == owner.TeamIndex).Take(100).ToArray();
    var combat = reader.PlayerCombat(replay);
    var result = new {
        schema = 4, match_id = game.GameSessionId, playlist = game.CurrentPlaylist,
        build = replay.Info.Changelist,
        recorded = replay.Info.Timestamp.Year >= 2017 ? (DateTime?)replay.Info.Timestamp : null,
        match_started = Utc(game.UtcTimeStartedMatch),
        recorder = owner?.EpicId, recording_ms = replay.Info.LengthInMs,
        team = team.Select(p => new {
            account = p.EpicId, team = p.TeamIndex, is_recorder = p.IsReplayOwner,
            name = p.IsUsingAnonymousMode == true ? null : p.PlayerName ?? p.PlayerNameCustomOverride,
            kills = p.Kills, placement = p.Placement, alive = TimeAlive(p), reboots = p.RebootCounter,
            combat = p.Id is int id ? combat.GetValueOrDefault(id) : null
        }),
        // This feature set is the input for DuoDNA.
        stats = new {
            kills = stats?.Eliminations ?? owner?.Kills, damage, taken,
            ratio = taken > 0 ? Math.Round((double)damage!.Value / taken.Value, 2) : (double?)null,
            alive = TimeAlive(owner), assists = stats?.Assists, revives = stats?.Revives,
            placement = owner?.Placement ?? (int?)replay.TeamStats?.Position
        },
        // Replay-report fields are saved outside the DuoDNA metrics.
        report_stats = new {
            accuracy = accuracy is >= 0 and <= 1 ? accuracy : null,
            weapon_damage = stats?.WeaponDamage,
            other_damage = stats?.OtherDamage,
            structure_damage = stats?.DamageToStructures,
            materials_gathered = stats?.MaterialsGathered,
            materials_used = stats?.MaterialsUsed,
            distance_m = stats?.TotalTraveled / 100.0,
            team_kills = owner?.TeamKills,
            reboots = owner?.RebootCounter,
            players = replay.TeamStats?.TotalPlayers is > 0 ? (uint?)replay.TeamStats.TotalPlayers : null
        }
    };
    Console.Write(JsonSerializer.Serialize(result));
}
catch (Exception)
{
    Console.Error.WriteLine("Replay has no readable personal match report.");
    return 1;
}
return 0;
