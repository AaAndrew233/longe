using Formal.Vectors;
using Longe.Agent;
using Longe.Shiye.Worker;
using Xunit;

namespace Formal.Replay.Tests;

/// <summary>M15 #339 Part 1, M15-14, Shiye R-17 / R-18.
/// Exhaustive replay of <c>Formal.ManuscriptProvenance</c> against the real C# implementations
/// (<c>Longe.Shiye.Worker.ManuscriptProvenance</c> and <c>Longe.Agent.ResourceWritePolicy.MergeVolumeDiffCard</c>).</summary>
public sealed class ManuscriptProvenanceFormalVectorTests
{
    private const string FileName = "manuscript-provenance-vectors.json";

    public static IEnumerable<object[]> Cases() =>
        FormalVectors.All(FileName).Select(v => new object[] { v.Op, v.Name });

    private static ProvenanceDiffDecision ParseDecision(string text) => text switch
    {
        "pending" => ProvenanceDiffDecision.Pending,
        "accepted" => ProvenanceDiffDecision.Accepted,
        "rejected" => ProvenanceDiffDecision.Rejected,
        "voided" => ProvenanceDiffDecision.Voided,
        "outcome_unknown" => ProvenanceDiffDecision.OutcomeUnknown,
        _ => throw new InvalidOperationException(text)
    };

    private static string FormatMergeCard(ResourceWriteMergeCardVerdict v) => v switch
    {
        ResourceWriteMergeCardVerdict.MergeIntoExistingCard => "merge_into_existing_card",
        ResourceWriteMergeCardVerdict.CreateNewCard => "create_new_card",
        ResourceWriteMergeCardVerdict.DenySizeLimit => "deny_size_limit",
        _ => throw new InvalidOperationException(v.ToString())
    };

    [Theory]
    [MemberData(nameof(Cases))]
    public void MatchesLean(string op, string name)
    {
        var v = FormalVectors.Load(FileName, op).Single(x => x.Name == name);
        switch (op)
        {
            case "merge":
            {
                var actual = ManuscriptProvenance.Merge(
                    ManuscriptProvenance.Parse(v.GetString("a")),
                    ManuscriptProvenance.Parse(v.GetString("b")));
                Assert.Equal(v.GetString("expected"), ManuscriptProvenance.Format(actual));
                break;
            }
            case "split":
            {
                var (left, right) = ManuscriptProvenance.Split(ManuscriptProvenance.Parse(v.GetString("provenance")));
                var expected = v.Expected.EnumerateArray().Select(e => e.GetString()!).ToArray();
                Assert.Equal<string[]>(expected, [ManuscriptProvenance.Format(left), ManuscriptProvenance.Format(right)]);
                break;
            }
            case "onUserEdit":
            {
                var actual = ManuscriptProvenance.OnUserEdit(
                    ManuscriptProvenance.Parse(v.GetString("provenance")),
                    v.GetBoolean("changed"));
                Assert.Equal(v.GetString("expected"), ManuscriptProvenance.Format(actual));
                break;
            }
            case "onUserNew":
            {
                var actual = ManuscriptProvenance.OnUserNew(v.GetBoolean("isPaste"));
                Assert.Equal(v.GetString("expected"), ManuscriptProvenance.Format(actual));
                break;
            }
            case "onUserPasteInto":
            {
                var actual = ManuscriptProvenance.OnUserPasteInto(
                    ManuscriptProvenance.Parse(v.GetString("provenance")),
                    v.GetBoolean("nonEmpty"));
                Assert.Equal(v.GetString("expected"), ManuscriptProvenance.Format(actual));
                break;
            }
            case "onModelInsert":
            {
                var actual = ManuscriptProvenance.OnModelInsert(ParseDecision(v.GetString("decision")));
                if (v.Expected.ValueKind == System.Text.Json.JsonValueKind.Null)
                    Assert.Null(actual);
                else
                    Assert.Equal(v.Expected.GetString(), ManuscriptProvenance.Format(actual!.Value));
                break;
            }
            case "onModelEdit":
            {
                var (nextProv, mutated) = ManuscriptProvenance.OnModelEdit(
                    ManuscriptProvenance.Parse(v.GetString("provenance")),
                    ParseDecision(v.GetString("decision")),
                    v.GetBoolean("changed"));
                Assert.Equal(v.Expected.GetProperty("provenance").GetString(), ManuscriptProvenance.Format(nextProv));
                Assert.Equal(v.Expected.GetProperty("mutated").GetBoolean(), mutated);
                break;
            }
            case "hasModelInvolvement":
            {
                Assert.Equal(v.GetBoolean("expected"),
                    ManuscriptProvenance.HasModelInvolvement(ManuscriptProvenance.Parse(v.GetString("provenance"))));
                break;
            }
            case "mergeVolumeDiffCard":
            {
                var actual = ResourceWritePolicy.MergeVolumeDiffCard(
                    v.GetBoolean("sameTurn"),
                    v.GetBoolean("sameContainer"),
                    v.GetBoolean("sameItem"),
                    v.GetBoolean("existingPending"),
                    v.GetBoolean("baseDigestMatches"),
                    v.GetBoolean("mergedWithinSize"));
                Assert.Equal(v.GetString("expected"), FormatMergeCard(actual));
                break;
            }
            default:
                throw new InvalidOperationException(op);
        }
    }

    [Fact]
    public void ExhaustiveDomainHasExactSizeAndAllOpsReplayed()
    {
        var counts = FormalVectors.All(FileName).GroupBy(v => v.Op).ToDictionary(g => g.Key, g => g.Count());
        Assert.Equal(
            ["hasModelInvolvement", "merge", "mergeVolumeDiffCard", "onModelEdit", "onModelInsert", "onUserEdit", "onUserNew", "onUserPasteInto", "split"],
            counts.Keys.Order());
        Assert.Equal(9, counts["merge"]);
        Assert.Equal(3, counts["split"]);
        Assert.Equal(6, counts["onUserEdit"]);
        Assert.Equal(2, counts["onUserNew"]);
        Assert.Equal(6, counts["onUserPasteInto"]);
        Assert.Equal(5, counts["onModelInsert"]);
        Assert.Equal(30, counts["onModelEdit"]);
        Assert.Equal(3, counts["hasModelInvolvement"]);
        Assert.Equal(64, counts["mergeVolumeDiffCard"]);
        Assert.Equal(128, counts.Values.Sum());
    }
}
