using System.Text;

namespace LongePlugins.AgentAcp;

/// <summary>
/// R-59 (#231). Authorized message projected from ContextView.Authorized for bounded ACP session replay.
/// Callers must exclude revoked turns, D-39 erased attachment bytes, and D-85/D-89 cold-review entries.
/// </summary>
public sealed record AcpReplayMessage(
    string Role,
    string Content,
    bool HasToolCalls = false,
    string? ToolCallId = null,
    string[]? OpenCallIds = null,
    bool Revoked = false,
    bool ColdReview = false,
    bool AttachmentErased = false);

internal sealed record AcpReplayBudgetConfig(
    int ContextWindowTokens = 200_000,
    double HistoryTokenShare = 0.25,
    int MaxUtf8Bytes = 160 * 1024,
    int MinHistoryFloorBytes = 8 * 1024,
    int MaxToolOutputBytes = 4 * 1024,
    int ClippedToolOutputBytes = 1 * 1024)
{
    internal int TokenBudget => Math.Max(1, (int)Math.Floor(Math.Max(1, ContextWindowTokens) * Math.Clamp(HistoryTokenShare, 0.05, 0.9)));
}

internal sealed record AcpReplayOutcome(
    string Prompt,
    AcpReplayMessage[] KeptMessages,
    int TokenBudget,
    int EstimatedTokens,
    int HistoryByteBudget,
    int Utf8Bytes,
    int DroppedMessages,
    int DroppedUserGroups,
    int TrimmedToolOutputs,
    int ExcludedUnauthorized,
    bool LatestExceededBudget);

/// <summary>
/// R-59 (#231). Token (25% window default) + UTF-8 byte dual-budget replay truncator for ACP session rebuilds.
/// Keeps the latest user message verbatim, trims old oversized tool outputs first, and drops earliest whole
/// user-message boundaries so tool call/result pairs are never torn apart.
/// </summary>
internal static class AcpReplayBudget
{
    private static readonly UTF8Encoding Utf8 = new(encoderShouldEmitUTF8Identifier: false, throwOnInvalidBytes: false);

    internal static int EstimateTokens(string text)
    {
        if (string.IsNullOrEmpty(text)) return 0;
        var ascii = 0;
        var nonAscii = 0;
        foreach (var rune in text.EnumerateRunes())
        {
            if (rune.IsAscii) ascii++;
            else nonAscii++;
        }
        return nonAscii + ascii / 4 + (ascii % 4 == 0 ? 0 : 1);
    }

    internal static AcpReplayOutcome Build(
        string systemPrompt,
        IReadOnlyList<AcpReplayMessage> authorizedHistory,
        string latestUserPrompt,
        AcpReplayBudgetConfig? config = null)
    {
        var cfg = config ?? new();
        var systemBytes = Utf8.GetByteCount(systemPrompt);
        var maxBytes = Math.Max(1, cfg.MaxUtf8Bytes);
        var floorBytes = Math.Clamp(cfg.MinHistoryFloorBytes, 0, maxBytes);
        var historyByteBudget = Math.Max(floorBytes, maxBytes - systemBytes);
        var tokenBudget = cfg.TokenBudget;

        var excluded = 0;
        var cleanHistory = new List<AcpReplayMessage>(authorizedHistory.Count);
        foreach (var msg in authorizedHistory)
        {
            if (msg.Revoked || msg.ColdReview || msg.Role is not ("user" or "assistant" or "tool"))
            {
                excluded++;
                continue;
            }
            if (msg.AttachmentErased)
            {
                excluded++;
                cleanHistory.Add(msg with { Content = "（已删除的附件内容已略去）" });
                continue;
            }
            cleanHistory.Add(msg);
        }

        var latest = new AcpReplayMessage("user", latestUserPrompt);
        var groups = GroupByUserBoundary(cleanHistory);

        // Each non-final block owns its following blank line. Account for that
        // delimiter once, then trim/drop by delta and render the surviving suffix once.
        static long Cost(AcpReplayMessage item) => 4L + EstimateTokens(item.Content);
        static long Bytes(AcpReplayMessage item, bool latest = false) =>
            (latest ? 2L : 3L) + Utf8.GetByteCount(Label(item, latest)) + Utf8.GetByteCount(item.Content);
        var tokens = Cost(latest);
        var bytes = Bytes(latest, true);
        foreach (var item in cleanHistory)
        {
            tokens += Cost(item);
            bytes += Bytes(item);
        }
        bool Fits() => tokens <= tokenBudget && bytes <= historyByteBudget;
        var trimmed = 0;
        var droppedGroups = 0;
        var droppedMessages = 0;
        for (var g = 0; g < groups.Count && !Fits(); g++)
        {
            var group = groups[g];
            for (var m = 0; m < group.Count && !Fits(); m++)
            {
                var item = group[m];
                if (item.Role != "tool") continue;
                var rawBytes = Utf8.GetByteCount(item.Content);
                if (rawBytes <= cfg.MaxToolOutputBytes) continue;
                var clipped = ClipUtf8(item.Content, cfg.ClippedToolOutputBytes, rawBytes);
                var clippedBytes = Utf8.GetByteCount(clipped);
                if (clippedBytes >= rawBytes) continue;
                tokens += EstimateTokens(clipped) - EstimateTokens(item.Content);
                bytes += clippedBytes - rawBytes;
                group[m] = item with { Content = clipped };
                trimmed++;
            }
        }
        while (droppedGroups < groups.Count && !Fits())
        {
            var group = groups[droppedGroups++];
            foreach (var item in group)
            {
                tokens -= Cost(item);
                bytes -= Bytes(item);
            }
            droppedMessages += group.Count;
        }
        var kept = new List<AcpReplayMessage>(cleanHistory.Count - droppedMessages + 1);
        for (var g = droppedGroups; g < groups.Count; g++) kept.AddRange(groups[g]);
        kept.Add(latest);
        return new AcpReplayOutcome(
            Render(kept),
            kept.ToArray(),
            tokenBudget,
            checked((int)tokens),
            historyByteBudget,
            checked((int)bytes),
            droppedMessages,
            droppedGroups,
            trimmed,
            excluded,
            LatestExceededBudget: !Fits());
    }

    private static List<List<AcpReplayMessage>> GroupByUserBoundary(List<AcpReplayMessage> history)
    {
        List<List<AcpReplayMessage>> groups = [];
        List<AcpReplayMessage>? current = null;
        var openCalls = new HashSet<string>(StringComparer.Ordinal);

        foreach (var msg in history)
        {
            if (msg.Role == "user" && (current == null || openCalls.Count == 0))
            {
                current = [];
                groups.Add(current);
            }
            else if (current == null)
            {
                current = [];
                groups.Add(current);
            }

            current.Add(msg);
            if (msg.Role == "assistant" && msg.OpenCallIds is { Length: > 0 } ids)
            {
                foreach (var id in ids)
                    if (!string.IsNullOrEmpty(id)) openCalls.Add(id);
            }
            else if (msg.Role == "tool" && !string.IsNullOrEmpty(msg.ToolCallId))
            {
                openCalls.Remove(msg.ToolCallId);
            }
        }
        return groups;
    }

    private static string Label(AcpReplayMessage message, bool latest) =>
        latest ? "用户这次说：" : message.Role switch
        {
            "user" => "用户之前说：",
            "assistant" => "之前的答复：",
            _ => "之前的工具输出："
        };

    private static string Render(List<AcpReplayMessage> messages)
    {
        var sb = new StringBuilder();
        for (var i = 0; i < messages.Count; i++)
        {
            var m = messages[i];
            var label = Label(m, i == messages.Count - 1);
            if (sb.Length > 0) sb.Append('\n');
            sb.Append(label).Append('\n').Append(m.Content).Append('\n');
        }
        return sb.ToString();
    }

    private static string ClipUtf8(string value, int targetBytes, int originalBytes)
    {
        var marker = $"\n…（已裁剪旧工具输出，原 {originalBytes} 字节）";
        var keep = Math.Max(0, targetBytes - Utf8.GetByteCount(marker));
        var chars = 0;
        var used = 0;
        foreach (var rune in value.EnumerateRunes())
        {
            var sz = rune.Utf8SequenceLength;
            if (used + sz > keep) break;
            chars += rune.Utf16SequenceLength;
            used += sz;
        }
        return string.Concat(value.AsSpan(0, chars), marker);
    }
}
