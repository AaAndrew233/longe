using Formal.Vectors;
using Longe.Agent;
using Xunit;

namespace Formal.Replay.Tests;

/// <summary>Workbench R-14, R-61, R-62 (S-22, S-28, #46, #47). Exhaustive replay of M3 update/rollback/progress vectors.</summary>
public sealed class M3UpdateFormalVectorTests
{
    private const string FileName = "m3-update-vectors.json";

    public static IEnumerable<object[]> Cases() =>
        FormalVectors.All(FileName).Select(v => new object[] { v.Op, v.Name });

    private static PackageKind ParseKind(string text) => text switch
    {
        "skill" => PackageKind.Skill,
        "tutorial" => PackageKind.Tutorial,
        _ => throw new InvalidOperationException(text)
    };

    private static PackageIntegrity ParseIntegrity(string text) => text switch
    {
        "allOk" => PackageIntegrity.AllOk,
        "badSigOrSource" => PackageIntegrity.BadSigOrSource,
        "badDigest" => PackageIntegrity.BadDigest,
        "badFormat" => PackageIntegrity.BadFormat,
        "badAssets" => PackageIntegrity.BadAssets,
        "badGrid" => PackageIntegrity.BadGrid,
        _ => throw new InvalidOperationException(text)
    };

    private static string OutcomeText(M3UpdateOutcome outcome) => outcome switch
    {
        M3UpdateOutcome.Activate => "activate",
        M3UpdateOutcome.AwaitPermissionConfirm => "awaitPermissionConfirm",
        M3UpdateOutcome.Reject => "reject",
        M3UpdateOutcome.Rollback => "rollback",
        _ => throw new InvalidOperationException(outcome.ToString())
    };

    private static string BasisText(TaskBasisStatus status) => status switch
    {
        TaskBasisStatus.ExactActive => "exactActive",
        TaskBasisStatus.ExactArchived => "exactArchived",
        TaskBasisStatus.MissingGap => "missingGap",
        _ => throw new InvalidOperationException(status.ToString())
    };

    private static string ProgressText(TransferProgressState state) => state switch
    {
        TransferProgressState.NotStarted => "notStarted",
        TransferProgressState.Partial => "partial",
        TransferProgressState.Complete => "complete",
        _ => throw new InvalidOperationException(state.ToString())
    };

    [Theory]
    [MemberData(nameof(Cases))]
    public void MatchesLean(string op, string name)
    {
        var v = FormalVectors.Load(FileName, op).Single(x => x.Name == name);
        switch (op)
        {
            case "evaluate":
                var inp = new M3UpdateDecisionInput(
                    ParseKind(v.GetString("kind")),
                    ParseIntegrity(v.GetString("integrity")),
                    v.GetBoolean("addsPermissionOrEgress"),
                    v.GetBoolean("permissionConfirmed"),
                    v.GetBoolean("userAccepted"),
                    v.GetBoolean("interrupted"));
                var outcome = M3UpdateRules.Evaluate(inp);
                var activeAfter = M3UpdateRules.ApplyVersion(1, 2, inp);
                Assert.Equal(v.GetString("expected"), $"{OutcomeText(outcome)}/{activeAfter}");
                break;
            case "permission":
                Assert.Equal(v.GetBoolean("expected"),
                    M3UpdateRules.EffectivePermission(
                        v.GetBoolean("toolGranted"),
                        v.GetBoolean("versionRequiresPerm"),
                        v.GetBoolean("restoredOld")));
                break;
            case "basis":
                Assert.Equal(v.GetString("expected"),
                    BasisText(M3UpdateRules.ResolveTaskBasis(
                        v.GetBoolean("matchesActive"),
                        v.GetBoolean("matchesArchived"))));
                break;
            case "progress":
                Assert.Equal(v.GetString("expected"),
                    ProgressText(M3TransferRules.ComputeProgress(
                        v.GetInt32("approved"),
                        v.GetInt32("total"))));
                break;
            default:
                throw new InvalidOperationException(op);
        }
    }

    [Fact]
    public void ExhaustiveDomainHasExactSizeAndAllOpsReplayed()
    {
        var counts = FormalVectors.All(FileName).GroupBy(v => v.Op).ToDictionary(g => g.Key, g => g.Count());
        Assert.Equal(["basis", "evaluate", "permission", "progress"], counts.Keys.Order());
        Assert.Equal(2 * 6 * 2 * 2 * 2 * 2, counts["evaluate"]);
        Assert.Equal(2 * 2 * 2, counts["permission"]);
        Assert.Equal(2 * 2, counts["basis"]);
        Assert.Equal(3 * 3, counts["progress"]);
    }
}
