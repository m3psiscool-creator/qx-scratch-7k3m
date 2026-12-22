using System.Text.Json;
using FortniteReplayReader;
using FortniteReplayReader.Models;
using Unreal.Core.Models.Enums;

try
{
    var replay = new ReplayReader(parseMode: ParseMode.Full).ReadReplay(args.Single());
    if (replay.Info.IsLive) throw new InvalidDataException();
    var game = replay.GameData;
    var owner = replay.PlayerData.FirstOrDefault(p => p.IsReplayOwner);
    var stats = replay.Stats;
    if (stats == null && owner?.Kills == null && owner?.Placement == null)
        throw new InvalidDataException();

    // Death and bus exit use world seconds. Spectating time and the lobby
    // countdown do not count. Suppress this measure in respawn playlists and
    // for players with a recorded reboot because the gaps are not known.
    double? alive = null;
    var exit = owner?.Locations.FirstOrDefault(p => p.bIsSkydivingFromBus == true);
    double? start = exit?.ReplicatedWorldTimeSecondsDouble ?? exit?.ReplicatedWorldTimeSeconds;
    var playlist = game.CurrentPlaylist ?? "";
    if (owner != null && owner.RebootCounter.GetValueOrDefault() == 0 &&
        !playlist.Contains("reload", StringComparison.OrdinalIgnoreCase) &&
        !playlist.Contains("respawn", StringComparison.OrdinalIgnoreCase) &&
        !replay.KillFeed.Any(k => k.PlayerId == owner.Id && k.IsRevived) &&
        start is > 0)
    {
        double? end = owner.DeathTimeDouble ?? owner.DeathTime;
        if (owner.Placement == 1 && end == null) end = game.MatchEndTime;
        double? seconds = end - start;
        if (seconds >= 0 && seconds <= replay.Info.LengthInMs / 1000.0)
            alive = Math.Round(seconds.Value);
    }
    var damage = stats?.DamageToPlayers;
    var taken = stats?.DamageTaken;
    var accuracy = stats?.Accuracy;
    var team = owner?.TeamIndex == null ? Array.Empty<PlayerData>() :
        replay.PlayerData.Where(p => !p.IsBot && p.TeamIndex == owner.TeamIndex).Take(100).ToArray();
    var result = new {
        schema = 2, match_id = game.GameSessionId, playlist = game.CurrentPlaylist,
        build = replay.Info.Changelist, recorded = replay.Info.Timestamp,
        recorder = owner?.EpicId, recording_ms = replay.Info.LengthInMs,
        team = team.Select(p => new { account = p.EpicId, team = p.TeamIndex, kills = p.Kills, placement = p.Placement }),
        // This feature set is the input for DuoDNA.
        stats = new {
            kills = stats?.Eliminations ?? owner?.Kills, damage, taken,
            ratio = taken > 0 ? Math.Round((double)damage!.Value / taken.Value, 2) : (double?)null,
            alive, assists = stats?.Assists, revives = stats?.Revives,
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
