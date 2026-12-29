namespace Longe.Shiye.Worker;

/// <summary>M15 #339 Part 1, M15-14, Shiye R-17.
/// Three-state paragraph provenance stored on every paragraph of a manuscript volume.</summary>
internal enum ParagraphProvenance
{
    Human,
    ModelEdited,
    Model
}

/// <summary>M15 #339 Part 1, Shiye R-17. Mirrors <c>Formal.ManuscriptProvenance.DiffDecision</c>.</summary>
internal enum ProvenanceDiffDecision
{
    Pending,
    Accepted,
    Rejected,
    Voided,
    OutcomeUnknown
}

/// <summary>M15 #339 Part 1, Shiye R-17. Immutable snapshot of one paragraph for reconciliation.</summary>
internal sealed record ParagraphState(string Id, string Text, ParagraphProvenance Provenance);

/// <summary>M15 #339 Part 1, M15-14, Shiye R-17.
/// Pure provenance state machine mirrored 1-to-1 by <c>formal/Formal/ManuscriptProvenance.lean</c>
/// and <c>apps/shiye/provenance.js</c>, plus lossless paragraph reconciliation for accepted model writes
/// and worker-authoritative enforcement on user saves (never allowing downgrade back to <c>human</c>).</summary>
internal static class ManuscriptProvenance
{
    internal const string HumanWire = "human";
    internal const string ModelWire = "model";
    internal const string ModelEditedWire = "model_edited";

    internal static ParagraphProvenance Parse(string? value) => value switch
    {
        HumanWire => ParagraphProvenance.Human,
        ModelWire => ParagraphProvenance.Model,
        ModelEditedWire => ParagraphProvenance.ModelEdited,
        _ => throw new InvalidOperationException($"Unknown provenance: {value}")
    };

    internal static bool TryParse(string? value, out ParagraphProvenance provenance)
    {
        switch (value)
        {
            case HumanWire:
                provenance = ParagraphProvenance.Human;
                return true;
            case ModelWire:
                provenance = ParagraphProvenance.Model;
                return true;
            case ModelEditedWire:
                provenance = ParagraphProvenance.ModelEdited;
                return true;
            default:
                provenance = ParagraphProvenance.Human;
                return false;
        }
    }

    internal static string Format(ParagraphProvenance provenance) => provenance switch
    {
        ParagraphProvenance.Human => HumanWire,
        ParagraphProvenance.ModelEdited => ModelEditedWire,
        ParagraphProvenance.Model => ModelWire,
        _ => throw new InvalidOperationException(provenance.ToString())
    };

    /// <summary>Closeness-to-model rank: human (0) &lt; model_edited (1) &lt; model (2).</summary>
    internal static int Rank(ParagraphProvenance provenance) => provenance switch
    {
        ParagraphProvenance.Human => 0,
        ParagraphProvenance.ModelEdited => 1,
        ParagraphProvenance.Model => 2,
        _ => 0
    };

    /// <summary>True iff model authored or modified the paragraph (monotone invariant: never reverts to human).</summary>
    internal static bool HasModelInvolvement(ParagraphProvenance provenance) =>
        provenance != ParagraphProvenance.Human;

    /// <summary>Shiye R-17: merging two paragraphs takes whichever provenance is closest to model.</summary>
    internal static ParagraphProvenance Merge(ParagraphProvenance a, ParagraphProvenance b) =>
        Rank(a) >= Rank(b) ? a : b;

    /// <summary>Shiye R-17: splitting a paragraph preserves its provenance on both halves.</summary>
    internal static (ParagraphProvenance Left, ParagraphProvenance Right) Split(ParagraphProvenance p) => (p, p);

    /// <summary>Shiye R-17: editing any character of a model paragraph marks it model_edited; never reverts to human.</summary>
    internal static ParagraphProvenance OnUserEdit(ParagraphProvenance p, bool changed)
    {
        if (!changed) return p;
        return p switch
        {
            ParagraphProvenance.Human => ParagraphProvenance.Human,
            ParagraphProvenance.Model => ParagraphProvenance.ModelEdited,
            ParagraphProvenance.ModelEdited => ParagraphProvenance.ModelEdited,
            _ => p
        };
    }

    /// <summary>Shiye R-17: new user-typed or pasted paragraphs are recorded as human ("按操作记").</summary>
    internal static ParagraphProvenance OnUserNew(bool isPaste)
    {
        _ = isPaste;
        return ParagraphProvenance.Human;
    }

    /// <summary>Shiye R-17: pasting into an existing paragraph acts as a user edit and never reverts non-human to human.</summary>
    internal static ParagraphProvenance OnUserPasteInto(ParagraphProvenance p, bool nonEmpty) =>
        OnUserEdit(p, nonEmpty);

    /// <summary>Shiye R-17: model-inserted paragraph enters as model ONLY when diff card is accepted.</summary>
    internal static ParagraphProvenance? OnModelInsert(ProvenanceDiffDecision decision) =>
        decision == ProvenanceDiffDecision.Accepted ? ParagraphProvenance.Model : null;

    /// <summary>Shiye R-17: model edit updates provenance/text ONLY when accepted and changed; unaccepted diffs mutate nothing.</summary>
    internal static (ParagraphProvenance Provenance, bool Mutated) OnModelEdit(
        ParagraphProvenance p, ProvenanceDiffDecision decision, bool changed)
    {
        if (decision != ProvenanceDiffDecision.Accepted || !changed)
            return (p, false);
        var next = p switch
        {
            ParagraphProvenance.Human => ParagraphProvenance.ModelEdited,
            ParagraphProvenance.Model => ParagraphProvenance.Model,
            ParagraphProvenance.ModelEdited => ParagraphProvenance.ModelEdited,
            _ => p
        };
        return (next, true);
    }

    /// <summary>Lossless canonical split between volume plain text and paragraph list using "\n\n".
    /// Guarantee: JoinCanonical(SplitCanonical(s)) == s for every string s.</summary>
    internal static string[] SplitCanonical(string body) =>
        body.Length == 0 ? [] : body.Split("\n\n", StringSplitOptions.None);

    internal static string JoinCanonical(IEnumerable<string> texts) =>
        string.Join("\n\n", texts);

    /// <summary>Shiye R-17: reconciles a newly accepted model volume body against the existing volume paragraphs.
    /// Exact unchanged paragraphs keep their original stable ID and provenance; modified existing paragraphs
    /// keep their stable ID and evolve via <see cref="OnModelEdit"/> (human -> model_edited, model -> model,
    /// model_edited -> model_edited); newly inserted/appended paragraphs get fresh stable IDs and <c>model</c>;
    /// merged old paragraphs fold provenance via <see cref="Merge"/> before <see cref="OnModelEdit"/>.</summary>
    internal static List<ParagraphState> ReconcileAcceptedModelBody(
        IReadOnlyList<ParagraphState> oldParagraphs,
        string newBody,
        Func<string> makeId)
    {
        var nextTexts = SplitCanonical(newBody);
        if (nextTexts.Length == 0) return [];
        if (oldParagraphs.Count == 0)
        {
            var created = new List<ParagraphState>(nextTexts.Length);
            foreach (var text in nextTexts)
                created.Add(new ParagraphState(makeId(), text, OnModelInsert(ProvenanceDiffDecision.Accepted)!.Value));
            return created;
        }

        var anchors = ComputeExactLcsAnchors(oldParagraphs, nextTexts);
        var result = new List<ParagraphState>(nextTexts.Length);
        var oldPos = 0;
        var newPos = 0;

        for (var a = 0; a <= anchors.Count; a++)
        {
            var oldLimit = a < anchors.Count ? anchors[a].OldIndex : oldParagraphs.Count;
            var newLimit = a < anchors.Count ? anchors[a].NewIndex : nextTexts.Length;
            var gOld = oldLimit - oldPos;
            var gNew = newLimit - newPos;

            if (gNew > 0)
            {
                if (gOld == 0)
                {
                    for (var j = newPos; j < newLimit; j++)
                        result.Add(new ParagraphState(makeId(), nextTexts[j], OnModelInsert(ProvenanceDiffDecision.Accepted)!.Value));
                }
                else if (gNew == 1 && gOld > 1)
                {
                    var folded = oldParagraphs[oldPos].Provenance;
                    for (var i = oldPos + 1; i < oldLimit; i++)
                        folded = Merge(folded, oldParagraphs[i].Provenance);
                    var (nextProv, _) = OnModelEdit(folded, ProvenanceDiffDecision.Accepted, changed: true);
                    result.Add(new ParagraphState(oldParagraphs[oldPos].Id, nextTexts[newPos], nextProv));
                }
                else
                {
                    var paired = Math.Min(gOld, gNew);
                    for (var k = 0; k < paired; k++)
                    {
                        var oldItem = oldParagraphs[oldPos + k];
                        var (nextProv, _) = OnModelEdit(oldItem.Provenance, ProvenanceDiffDecision.Accepted, changed: true);
                        result.Add(new ParagraphState(oldItem.Id, nextTexts[newPos + k], nextProv));
                    }
                    for (var k = paired; k < gNew; k++)
                    {
                        result.Add(new ParagraphState(makeId(), nextTexts[newPos + k], OnModelInsert(ProvenanceDiffDecision.Accepted)!.Value));
                    }
                }
            }

            if (a < anchors.Count)
            {
                var kept = oldParagraphs[oldLimit];
                result.Add(kept);
                oldPos = oldLimit + 1;
                newPos = newLimit + 1;
            }
        }

        return result;
    }

    /// <summary>Worker-authoritative provenance calculation for a user-saved paragraph (R-17).
    /// Never trusts the page to downgrade any non-human source paragraph back to <c>human</c>.</summary>
    internal static ParagraphProvenance ReconcileUserParagraph(
        IReadOnlyList<ParagraphState> sourceDiskParagraphs,
        string? originOp,
        string nextText,
        bool userEditedFlag)
    {
        if (sourceDiskParagraphs.Count == 0)
            return OnUserNew(isPaste: originOp == "paste");

        if (sourceDiskParagraphs.Count == 1)
        {
            var old = sourceDiskParagraphs[0];
            if (originOp == "split")
            {
                var baseProv = Split(old.Provenance).Left;
                return userEditedFlag ? OnUserEdit(baseProv, changed: true) : baseProv;
            }
            var changed = userEditedFlag || !string.Equals(old.Text, nextText, StringComparison.Ordinal);
            return originOp == "paste"
                ? OnUserPasteInto(old.Provenance, changed)
                : OnUserEdit(old.Provenance, changed);
        }

        var merged = sourceDiskParagraphs[0].Provenance;
        for (var i = 1; i < sourceDiskParagraphs.Count; i++)
            merged = Merge(merged, sourceDiskParagraphs[i].Provenance);

        // If user also edited text beyond simply concatenating the merged sources, apply OnUserEdit (still never human!).
        return userEditedFlag ? OnUserEdit(merged, changed: true) : merged;
    }

    private static List<(int OldIndex, int NewIndex)> ComputeExactLcsAnchors(
        IReadOnlyList<ParagraphState> oldParagraphs,
        string[] nextTexts)
    {
        var m = oldParagraphs.Count;
        var n = nextTexts.Length;
        // Trim exact matching prefix and suffix first for O(1) memory on common append/edit cases.
        var prefix = 0;
        while (prefix < m && prefix < n && string.Equals(oldParagraphs[prefix].Text, nextTexts[prefix], StringComparison.Ordinal))
            prefix++;
        var suffix = 0;
        while (suffix < m - prefix && suffix < n - prefix &&
               string.Equals(oldParagraphs[m - 1 - suffix].Text, nextTexts[n - 1 - suffix], StringComparison.Ordinal))
            suffix++;

        var anchors = new List<(int OldIndex, int NewIndex)>(prefix + suffix);
        for (var i = 0; i < prefix; i++) anchors.Add((i, i));

        var midOld = m - prefix - suffix;
        var midNew = n - prefix - suffix;
        if (midOld > 0 && midNew > 0)
        {
            if ((long)midOld * midNew <= 1_000_000)
            {
                var dp = new int[midOld + 1, midNew + 1];
                for (var i = midOld - 1; i >= 0; i--)
                {
                    for (var j = midNew - 1; j >= 0; j--)
                    {
                        if (string.Equals(oldParagraphs[prefix + i].Text, nextTexts[prefix + j], StringComparison.Ordinal))
                            dp[i, j] = dp[i + 1, j + 1] + 1;
                        else
                            dp[i, j] = Math.Max(dp[i + 1, j], dp[i, j + 1]);
                    }
                }
                int oi = 0, nj = 0;
                while (oi < midOld && nj < midNew)
                {
                    if (string.Equals(oldParagraphs[prefix + oi].Text, nextTexts[prefix + nj], StringComparison.Ordinal))
                    {
                        anchors.Add((prefix + oi, prefix + nj));
                        oi++;
                        nj++;
                    }
                    else if (dp[oi + 1, nj] >= dp[oi, nj + 1])
                    {
                        oi++;
                    }
                    else
                    {
                        nj++;
                    }
                }
            }
            else
            {
                // Fallback greedy unique-text anchoring for very large paragraph counts.
                var lastNew = -1;
                var map = new Dictionary<string, Queue<int>>(StringComparer.Ordinal);
                for (var j = 0; j < midNew; j++)
                {
                    var t = nextTexts[prefix + j];
                    if (!map.TryGetValue(t, out var q)) map[t] = q = new Queue<int>();
                    q.Enqueue(j);
                }
                for (var i = 0; i < midOld; i++)
                {
                    var t = oldParagraphs[prefix + i].Text;
                    if (!map.TryGetValue(t, out var q)) continue;
                    while (q.Count > 0 && q.Peek() <= lastNew) q.Dequeue();
                    if (q.Count > 0)
                    {
                        var j = q.Dequeue();
                        anchors.Add((prefix + i, prefix + j));
                        lastNew = j;
                    }
                }
            }
        }

        for (var k = suffix - 1; k >= 0; k--)
            anchors.Add((m - 1 - k, n - 1 - k));
        return anchors;
    }
}
