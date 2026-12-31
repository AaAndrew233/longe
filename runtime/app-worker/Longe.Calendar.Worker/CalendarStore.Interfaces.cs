using System.Globalization;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;

namespace Longe.Calendar.Worker;

internal sealed partial class CalendarStore
{
    private const string RemindersContainerId = "reminders";

    // ---- longe.resource.read@1 (Host-trusted read-only resource wiring, D-121 R-4) ----

    private async Task<JsonElement> HandleResourceReadAsync(string operation, JsonElement input, CancellationToken stop)
    {
        await gate.WaitAsync(stop).ConfigureAwait(false);
        try
        {
            var index = LoadIndexForRead();
            return operation switch
            {
                "listContainers" => ListContainers(index),
                "listItems" => ListItems(index, OptionalText(input, "containerId")),
                "readContainer" => ReadContainer(index, OptionalText(input, "containerId")),
                "readItem" => ReadItem(index, input),
                "search" => SearchResource(index, input),
                _ => throw new InvalidOperationException(operation)
            };
        }
        finally { gate.Release(); }
    }

    private JsonElement ListContainers(IndexDoc index)
    {
        var containers = new List<object>();
        var remFile = LoadRemindersForRead();
        var activeRemCount = remFile.Items.Count(r => r.Status != "pending");
        var remUpdated = remFile.Items.Count > 0 ? remFile.Items.Max(r => r.UpdatedAt) ?? "" : "";
        containers.Add(new { id = RemindersContainerId, name = "日历提醒", itemCount = activeRemCount, updatedAt = remUpdated });

        var byMonth = index.Days.Values
            .Where(d => d.HasBody || d.MomentCount > 0)
            .GroupBy(d => d.Date[..7], StringComparer.Ordinal)
            .OrderByDescending(g => g.Key, StringComparer.Ordinal);
        var room = ResourceRoom - 512;
        foreach (var g in byMonth)
        {
            var parts = g.Key.Split('-');
            var label = parts.Length == 2 ? $"{parts[0]}年{parts[1]}月 日志" : $"{g.Key} 日志";
            var row = new
            {
                id = "month_" + g.Key,
                name = label,
                itemCount = g.Count(),
                updatedAt = g.Max(x => x.UpdatedAt) ?? ""
            };
            var sz = Utf8WireBytes(row) + 1;
            if (room - sz < 0 && containers.Count > 1) break;
            room -= sz;
            containers.Add(row);
        }
        return Wire(new { containers });
    }

    private static bool TryParseMonthContainer(string? containerId, out string monthKey)
    {
        monthKey = "";
        if (string.IsNullOrEmpty(containerId) || !containerId.StartsWith("month_", StringComparison.Ordinal))
            return false;
        var mk = containerId["month_".Length..];
        if (!MonthPattern.IsMatch(mk)) return false;
        monthKey = mk;
        return true;
    }

    private JsonElement ListItems(IndexDoc index, string? containerId)
    {
        if (containerId == RemindersContainerId)
        {
            var remFile = LoadRemindersForRead();
            var active = remFile.Items.Where(r => r.Status != "pending").OrderBy(r => r.Date, StringComparer.Ordinal).ToArray();
            var container = new { id = RemindersContainerId, name = "日历提醒", itemCount = active.Length, updatedAt = active.Length > 0 ? active.Max(r => r.UpdatedAt) ?? "" : "" };
            var items = active.Take(100).Select(r => new
            {
                id = r.Id,
                title = $"{r.Date}{(string.IsNullOrEmpty(r.Time) ? "" : " " + r.Time)} · {r.Title}",
                updatedAt = r.UpdatedAt,
                digest = ReminderDigest(r)
            }).ToArray();
            return Wire(new { container, items, sensitivity = "public" });
        }
        if (!TryParseMonthContainer(containerId, out var monthKey))
            return Wire(new { container = (object?)null, items = Array.Empty<object>(), sensitivity = "public" });

        var days = index.Days.Values
            .Where(d => d.Date.StartsWith(monthKey + "-", StringComparison.Ordinal) && (d.HasBody || d.MomentCount > 0))
            .OrderBy(d => d.Date, StringComparer.Ordinal)
            .ToArray();
        var parts = monthKey.Split('-');
        var containerObj = new
        {
            id = containerId,
            name = $"{parts[0]}年{parts[1]}月 日志",
            itemCount = days.Length,
            updatedAt = days.Length > 0 ? days.Max(x => x.UpdatedAt) ?? "" : ""
        };
        var anySecret = days.Any(d => NormalizeSensitivity(d.Sensitivity) == "secret");
        var rows = days.Select(d => new
        {
            id = d.Date,
            title = string.IsNullOrWhiteSpace(d.Title) ? $"{d.Date} 日志" : $"{d.Date} · {d.Title}",
            updatedAt = d.UpdatedAt,
            digest = d.Digest
        }).ToArray();
        return Wire(new { container = containerObj, items = rows, sensitivity = anySecret ? "secret" : "public" });
    }

    private JsonElement ReadContainer(IndexDoc index, string? containerId)
    {
        if (containerId == RemindersContainerId)
        {
            var remFile = LoadRemindersForRead();
            var active = remFile.Items.Where(r => r.Status != "pending").OrderBy(r => r.Date, StringComparer.Ordinal).ToArray();
            var container = new { id = RemindersContainerId, name = "日历提醒", itemCount = active.Length, updatedAt = active.Length > 0 ? active.Max(r => r.UpdatedAt) ?? "" : "" };
            var items = new List<object>();
            var room = ResourceRoom - 512;
            foreach (var r in active)
            {
                var body = FormatReminderBody(r);
                var row = new
                {
                    id = r.Id,
                    title = $"{r.Date}{(string.IsNullOrEmpty(r.Time) ? "" : " " + r.Time)} · {r.Title}",
                    body,
                    excerpt = ClipRunes(body, 200),
                    updatedAt = r.UpdatedAt,
                    digest = ReminderDigest(r),
                    truncated = (bool?)null
                };
                var sz = Utf8WireBytes(row) + 1;
                if (room - sz < 0 && items.Count > 0) break;
                room -= sz;
                items.Add(row);
            }
            var digest = Convert.ToHexStringLower(SHA256.HashData(Encoding.UTF8.GetBytes(string.Join("|", active.Select(ReminderDigest)))));
            return Wire(new { container, items, digest, sensitivity = "public" });
        }

        if (!TryParseMonthContainer(containerId, out var monthKey))
            return Wire(new { container = (object?)null, items = Array.Empty<object>(), digest = "", sensitivity = "public" });

        var monthDoc = LoadMonthForRead(monthKey);
        var days = monthDoc.Days.Values.Where(d => !IsDayEmpty(d)).OrderBy(d => d.Date, StringComparer.Ordinal).ToArray();
        var parts = monthKey.Split('-');
        var containerObj = new
        {
            id = containerId,
            name = $"{parts[0]}年{parts[1]}月 日志",
            itemCount = days.Length,
            updatedAt = days.Length > 0 ? days.Max(x => x.UpdatedAt) ?? "" : ""
        };
        var anySecret = days.Any(d => NormalizeSensitivity(d.Sensitivity) == "secret");
        var monthDigest = Convert.ToHexStringLower(SHA256.HashData(Encoding.UTF8.GetBytes(string.Join("|", days.Select(d => d.Digest)))));
        var list = new List<object>();
        var budget = ResourceRoom - Utf8WireBytes(containerObj) - 512;
        foreach (var d in days)
        {
            var body = RenderDayPlainText(d);
            var title = string.IsNullOrWhiteSpace(d.Title) ? $"{d.Date} 日志" : $"{d.Date} · {d.Title}";
            var clipped = ClipUtf8(body, Math.Min(8000, Math.Max(512, budget - 300)));
            var truncated = clipped.Length < body.Length;
            var row = new
            {
                id = d.Date,
                title,
                body = clipped,
                excerpt = ClipRunes(body, 200),
                updatedAt = d.UpdatedAt,
                digest = d.Digest,
                truncated = truncated ? (bool?)true : null
            };
            var sz = Utf8WireBytes(row) + 1;
            if (budget - sz < 0 && list.Count > 0) break;
            budget -= sz;
            list.Add(row);
        }
        return Wire(new { container = containerObj, items = list, digest = monthDigest, sensitivity = anySecret ? "secret" : "public" });
    }

    private JsonElement ReadItem(IndexDoc index, JsonElement input)
    {
        var containerId = OptionalText(input, "containerId");
        var itemId = OptionalText(input, "itemId");
        var startCp = OptionalNullableInt(input, "start") ?? 0;
        var endCp = OptionalNullableInt(input, "end");
        if (startCp < 0 || (endCp is { } e && e < startCp))
            throw new InvalidOperationException("bad_range");

        if (containerId == RemindersContainerId && !string.IsNullOrWhiteSpace(itemId))
        {
            var remFile = LoadRemindersForRead();
            var r = remFile.Items.FirstOrDefault(x => x.Id == itemId && x.Status != "pending");
            if (r == null) return Wire(new { container = (object?)null, item = (object?)null, digest = "", sensitivity = "public" });
            var body = FormatReminderBody(r);
            var digest = ReminderDigest(r);
            var (slice, aStart, aEnd, totalLen, nextStart) = SliceByCodePoints(body, startCp, endCp, ResourceRoom - 1024);
            var container = new { id = RemindersContainerId, name = "日历提醒", itemCount = remFile.Items.Count(x => x.Status != "pending"), updatedAt = r.UpdatedAt };
            return Wire(new
            {
                container,
                item = new
                {
                    id = r.Id,
                    title = $"{r.Date}{(string.IsNullOrEmpty(r.Time) ? "" : " " + r.Time)} · {r.Title}",
                    body = slice,
                    excerpt = ClipRunes(body, 200),
                    updatedAt = r.UpdatedAt,
                    digest,
                    contentDigest = digest,
                    truncated = (aStart > 0 || nextStart != null) ? (bool?)true : null
                },
                digest,
                range = new { start = aStart, end = aEnd },
                totalLength = totalLen,
                nextStart,
                sensitivity = "public"
            });
        }

        if (!TryParseMonthContainer(containerId, out var monthKey) || string.IsNullOrWhiteSpace(itemId) || !DatePattern.IsMatch(itemId))
            return Wire(new { container = (object?)null, item = (object?)null, digest = "", sensitivity = "public" });

        var monthDoc = LoadMonthForRead(monthKey);
        if (!monthDoc.Days.TryGetValue(itemId, out var day) || IsDayEmpty(day))
            return Wire(new { container = (object?)null, item = (object?)null, digest = "", sensitivity = "public" });

        var fullText = RenderDayPlainText(day);
        var dayTitle = string.IsNullOrWhiteSpace(day.Title) ? $"{day.Date} 日志" : $"{day.Date} · {day.Title}";
        var sens = NormalizeSensitivity(day.Sensitivity);
        var contentDigest = ContentDigest(dayTitle, fullText);
        var parts = monthKey.Split('-');
        var containerObj = new { id = containerId, name = $"{parts[0]}年{parts[1]}月 日志", itemCount = monthDoc.Days.Count, updatedAt = day.UpdatedAt };
        var (seg, sStart, sEnd, totalLength, nextStartCp) = SliceByCodePoints(fullText, startCp, endCp, ResourceRoom - 1500);
        return Wire(new
        {
            container = containerObj,
            item = new
            {
                id = day.Date,
                title = dayTitle,
                body = seg,
                excerpt = ClipRunes(fullText, 200),
                updatedAt = day.UpdatedAt,
                digest = day.Digest,
                contentDigest,
                truncated = (sStart > 0 || nextStartCp != null) ? (bool?)true : null
            },
            digest = day.Digest,
            range = new { start = sStart, end = sEnd },
            totalLength,
            nextStart = nextStartCp,
            sensitivity = sens
        });
    }

    private JsonElement SearchResource(IndexDoc index, JsonElement input)
    {
        var containerId = OptionalText(input, "containerId");
        var query = (OptionalText(input, "query") ?? "").Trim();
        if (query.Length == 0 || CountCodePoints(query) > MaxSearchQueryCodePoints || HasControlChars(query))
            throw new InvalidOperationException("bad_query");
        var rawCursor = OptionalText(input, "cursor");
        var startIdx = 0;
        if (!string.IsNullOrEmpty(rawCursor))
        {
            if (rawCursor.Length > MaxSearchCursorLength || !int.TryParse(rawCursor, NumberStyles.None, CultureInfo.InvariantCulture, out startIdx) || startIdx < 0)
                throw new InvalidOperationException("bad_cursor");
        }

        if (!TryParseMonthContainer(containerId, out var monthKey))
            return Wire(new { container = (object?)null, hits = Array.Empty<object>(), nextCursor = (string?)null, sensitivity = "public" });

        var monthDoc = LoadMonthForRead(monthKey);
        var days = monthDoc.Days.Values.Where(d => !IsDayEmpty(d)).OrderBy(d => d.Date, StringComparer.Ordinal).ToArray();
        var parts = monthKey.Split('-');
        var containerObj = new { id = containerId, name = $"{parts[0]}年{parts[1]}月 日志", itemCount = days.Length, updatedAt = days.Length > 0 ? days.Max(x => x.UpdatedAt) ?? "" : "" };
        var anySecret = days.Any(d => NormalizeSensitivity(d.Sensitivity) == "secret");

        var hits = new List<object>();
        string? nextCursor = null;
        var room = ResourceRoom - 1024;
        for (var i = startIdx; i < days.Length; i++)
        {
            var d = days[i];
            var text = RenderDayPlainText(d);
            var pos = text.IndexOf(query, StringComparison.OrdinalIgnoreCase);
            if (pos < 0) continue;
            var startCp = CountCodePoints(text[..pos]);
            var endCp = startCp + CountCodePoints(query);
            var row = new
            {
                itemId = d.Date,
                itemTitle = string.IsNullOrWhiteSpace(d.Title) ? $"{d.Date} 日志" : $"{d.Date} · {d.Title}",
                start = startCp,
                end = endCp,
                snippet = ExtractSnippet(text, query, 220),
                digest = d.Digest
            };
            var sz = Utf8WireBytes(row) + 1;
            if (hits.Count >= MaxSearchHits || (room - sz < 0 && hits.Count > 0))
            {
                nextCursor = i.ToString(CultureInfo.InvariantCulture);
                break;
            }
            room -= sz;
            hits.Add(row);
        }
        return Wire(new { container = containerObj, hits, nextCursor, sensitivity = anySecret ? "secret" : "public" });
    }

    // ---- longe.resource.write@1 (Diff-confirmed journal writes) ----

    private async Task<JsonElement> HandleResourceWriteAsync(string operation, JsonElement input, CancellationToken stop)
    {
        await gate.WaitAsync(stop).ConfigureAwait(false);
        try
        {
            return operation switch
            {
                "propose" => ProposeResourceWrite(input),
                "apply" => ApplyResourceWrite(input),
                _ => throw new InvalidOperationException(operation)
            };
        }
        finally { gate.Release(); }
    }

    private JsonElement ProposeResourceWrite(JsonElement input)
    {
        var containerId = OptionalText(input, "containerId");
        var itemId = OptionalText(input, "itemId");
        var mode = OptionalText(input, "mode") ?? "replace";
        var expectedDigest = OptionalText(input, "expectedDigest") ?? "";
        var proposedBytes = OptionalInt(input, "proposedBytes", 0);

        if (proposedBytes > MaxResourceWriteBytes)
            return Wire(new { ok = false, code = "TOO_LARGE", detail = "单次写入超出 64 KiB 上限。" });
        if (!TryParseMonthContainer(containerId, out var monthKey) || string.IsNullOrWhiteSpace(itemId) || !DatePattern.IsMatch(itemId) || !itemId.StartsWith(monthKey + "-", StringComparison.Ordinal))
            return Wire(new { ok = false, code = "NOT_FOUND", detail = "未找到对应的月份日志容器或日期。" });
        if (mode is not ("create" or "replace" or "append"))
            return Wire(new { ok = false, code = "BAD_INPUT", detail = "写入模式仅支持 create、replace 或 append。" });

        var monthDoc = LoadMonthForRead(monthKey);
        var exists = monthDoc.Days.TryGetValue(itemId, out var day) && !IsDayEmpty(day);
        var currentDigest = exists ? day!.Digest : "";
        if (mode != "create" && !string.IsNullOrEmpty(expectedDigest) && currentDigest != expectedDigest)
            return Wire(new { ok = false, code = "DIGEST_CHANGED", currentDigest, detail = "该日日志已更新，请重新读取后再提议。" });

        var parts = monthKey.Split('-');
        return Wire(new
        {
            ok = true,
            code = "OK",
            container = new { id = containerId, name = $"{parts[0]}年{parts[1]}月 日志" },
            item = new { id = itemId, title = exists && !string.IsNullOrWhiteSpace(day!.Title) ? day.Title : $"{itemId} 日志" },
            currentDigest
        });
    }

    private JsonElement ApplyResourceWrite(JsonElement input)
    {
        var containerId = OptionalText(input, "containerId");
        var itemId = OptionalText(input, "itemId");
        var mode = OptionalText(input, "mode") ?? "replace";
        var expectedDigest = OptionalText(input, "expectedDigest") ?? "";
        var receiptId = OptionalText(input, "receiptId") ?? "";
        var title = OptionalText(input, "title");
        var body = OptionalText(input, "body") ?? "";

        if (Encoding.UTF8.GetByteCount(body) > MaxResourceWriteBytes)
            return Wire(new { ok = false, code = "TOO_LARGE", detail = "写入正文超出 64 KiB 上限。" });
        if (!TryParseMonthContainer(containerId, out var monthKey) || string.IsNullOrWhiteSpace(itemId) || !DatePattern.IsMatch(itemId) || !itemId.StartsWith(monthKey + "-", StringComparison.Ordinal))
            return Wire(new { ok = false, code = "NOT_FOUND", detail = "目标日志容器或日期无效。" });

        var index = LoadIndex();
        index.AppliedReceipts ??= [];
        var monthDoc = LoadMonth(monthKey);
        monthDoc.Days.TryGetValue(itemId, out var existing);
        var prevDigest = existing != null && !IsDayEmpty(existing) ? existing.Digest : "";

        if (!string.IsNullOrEmpty(receiptId) && index.AppliedReceipts.Contains(receiptId, StringComparer.Ordinal))
        {
            return Wire(new
            {
                ok = true,
                code = "OK",
                container = new { id = containerId, name = $"{monthKey} 日志" },
                item = new { id = itemId, title = existing?.Title ?? $"{itemId} 日志" },
                previousDigest = prevDigest,
                newDigest = prevDigest,
                contentDigest = prevDigest
            });
        }

        if (mode != "create" && !string.IsNullOrEmpty(expectedDigest) && prevDigest != expectedDigest)
            return Wire(new { ok = false, code = "DIGEST_CHANGED", detail = "该日日志已更新，已拒绝写入。" });

        if (existing == null)
        {
            existing = new DayDoc { Date = itemId, CreatedAt = NowIso() };
            monthDoc.Days[itemId] = existing;
        }

        if (!string.IsNullOrWhiteSpace(title))
            existing.Title = SanitizeInline(title, MaxDayTitleChars);
        existing.Body = mode == "append" && !string.IsNullOrWhiteSpace(existing.Body)
            ? existing.Body + "\n\n" + NormalizeNewlines(body)
            : NormalizeNewlines(body);
        existing.UpdatedAt = NowIso();
        existing.Digest = ComputeDayDigest(existing);

        index.Days[itemId] = BuildDaySummary(existing);
        if (!string.IsNullOrEmpty(receiptId))
        {
            index.AppliedReceipts.Add(receiptId);
            if (index.AppliedReceipts.Count > MaxAppliedReceipts)
                index.AppliedReceipts.RemoveRange(0, index.AppliedReceipts.Count - MaxAppliedReceipts);
        }

        WriteMonthAtomic(monthDoc);
        index.Revision++;
        WriteIndexAtomic(index);
        WriteReadableExportsAtomic(index, LoadRemindersForRead());

        var contentDigest = ContentDigest(existing.Title, RenderDayPlainText(existing));
        return Wire(new
        {
            ok = true,
            code = "OK",
            container = new { id = containerId, name = $"{monthKey} 日志" },
            item = new { id = itemId, title = string.IsNullOrWhiteSpace(existing.Title) ? $"{itemId} 日志" : existing.Title },
            previousDigest = prevDigest,
            newDigest = existing.Digest,
            contentDigest
        });
    }

    // ---- longe.calendar.reminder@1 (D-121 R-4 / R-5) ----

    private async Task<JsonElement> HandleCalendarInterfaceAsync(
        string operation, string? callerIdentity, bool callerTrustedProxy, JsonElement input, CancellationToken stop)
    {
        await gate.WaitAsync(stop).ConfigureAwait(false);
        try
        {
            return operation switch
            {
                "proposeReminder" => ProposeReminder(callerIdentity, callerTrustedProxy, input),
                "resolveReminder" => ResolveReminderViaInterface(callerTrustedProxy, input),
                "listUpcoming" => ListUpcoming(input),
                "searchJournal" => SearchJournalForAgent(input),
                "recordMemoryLink" => RecordMemoryLinkViaInterface(callerTrustedProxy, input),
                _ => throw new InvalidOperationException(operation)
            };
        }
        finally { gate.Release(); }
    }

    private JsonElement ProposeReminder(string? callerIdentity, bool callerTrustedProxy, JsonElement input)
    {
        var titleRaw = OptionalText(input, "title") ?? "";
        var title = SanitizeInline(titleRaw, MaxReminderTitleChars);
        if (title.Length == 0)
            return Wire(new { status = "refused", refused = "bad_input", detail = "提醒标题不能为空。" });

        var dateRaw = OptionalText(input, "date") ?? "";
        if (!DatePattern.IsMatch(dateRaw.Trim()) ||
            !DateOnly.TryParseExact(dateRaw.Trim(), "yyyy-MM-dd", CultureInfo.InvariantCulture, DateTimeStyles.None, out _))
            return Wire(new { status = "refused", refused = "bad_input", detail = "日期格式应为 YYYY-MM-DD。" });
        var date = dateRaw.Trim();

        var time = (OptionalText(input, "time") ?? "").Trim();
        if (time.Length > 0 && !TimePattern.IsMatch(time))
            return Wire(new { status = "refused", refused = "bad_input", detail = "时间格式应为 HH:mm。" });

        var notes = NormalizeNewlines(OptionalText(input, "notes") ?? "").Trim();
        if (notes.Length > MaxReminderNotesChars)
            return Wire(new { status = "refused", refused = "bad_input", detail = "备注不能超过 1000 字。" });

        var recurrence = (OptionalText(input, "recurrence") ?? "none").Trim();
        if (!AllowedRecurrence.Contains(recurrence))
            return Wire(new { status = "refused", refused = "bad_input", detail = "重复规则无效。" });

        var lunarMonth = OptionalNullableInt(input, "lunarMonth");
        var lunarDay = OptionalNullableInt(input, "lunarDay");
        var lunarLeap = OptionalNullableBool(input, "lunarLeap");
        if (recurrence == "lunar_yearly" && (lunarMonth is null or < 1 or > 12 || lunarDay is null or < 1 or > 30))
            return Wire(new { status = "refused", refused = "bad_input", detail = "农历每年重复需要有效的农历月日。" });

        var sessionPointer = OptionalText(input, "sessionPointer")?.Trim();
        if (!string.IsNullOrEmpty(sessionPointer) && (sessionPointer.Length > 256 || HasControlChars(sessionPointer)))
            return Wire(new { status = "refused", refused = "bad_input", detail = "会话指针无效。" });

        var dedupeKey = OptionalText(input, "dedupeKey")?.Trim();
        if (!string.IsNullOrEmpty(dedupeKey) && (dedupeKey.Length > 256 || HasControlChars(dedupeKey)))
            return Wire(new { status = "refused", refused = "bad_input", detail = "去重键无效。" });

        var sourceLabel = SanitizeInline(OptionalText(input, "sourceLabel") ?? "Longe Agent", 64);
        if (sourceLabel.Length == 0) sourceLabel = "Longe Agent";

        // R-5 §2: Only Host-trusted confirmation proxy may pass autoAccept=true. Untrusted callers MUST be rejected.
        var autoAccept = OptionalBool(input, "autoAccept", false);
        if (autoAccept && !callerTrustedProxy)
            return Wire(new { status = "refused", refused = "denied", detail = "未经过宿主确认不能直接激活提醒。" });

        var remFile = LoadReminders();
        if (!string.IsNullOrEmpty(dedupeKey))
        {
            var existing = remFile.Items.FirstOrDefault(r =>
                string.Equals(r.DedupeKey, dedupeKey, StringComparison.Ordinal) &&
                string.Equals(r.CallerIdentity ?? "", callerIdentity ?? "", StringComparison.Ordinal));
            if (existing != null)
            {
                return Wire(new { status = "existing", reminder = ProjectReminder(existing) });
            }
        }

        // R-5 §3: Pending inbox hard cap = 50 (never silently drop older proposals).
        if (!autoAccept && remFile.Items.Count(r => r.Status == "pending") >= MaxInboxPending)
            return Wire(new { status = "refused", refused = "INBOX_FULL", detail = "日历待收提醒已满 50 条，请先处理已有待收项。" });

        if (remFile.Items.Count >= MaxRemindersTotal)
            return Wire(new { status = "refused", refused = "limit", detail = "提醒数量已达上限。" });

        var now = NowIso();
        var doc = new ReminderDoc
        {
            Id = "rem_" + Guid.NewGuid().ToString("N")[..12],
            Title = title,
            Date = date,
            Time = time,
            Notes = notes,
            Recurrence = recurrence,
            LunarMonth = recurrence == "lunar_yearly" ? lunarMonth : null,
            LunarDay = recurrence == "lunar_yearly" ? lunarDay : null,
            LunarLeap = recurrence == "lunar_yearly" ? lunarLeap : null,
            Status = autoAccept ? "active" : "pending",
            Source = "agent",
            SourceLabel = sourceLabel,
            SessionPointer = string.IsNullOrEmpty(sessionPointer) ? null : sessionPointer,
            DedupeKey = string.IsNullOrEmpty(dedupeKey) ? null : dedupeKey,
            CallerIdentity = callerIdentity,
            CreatedAt = now,
            UpdatedAt = now
        };
        remFile.Items.Add(doc);
        var index = LoadIndex();
        WriteRemindersAtomic(remFile);
        index.Revision++;
        WriteIndexAtomic(index);
        WriteReadableExportsAtomic(index, remFile);

        return Wire(new { status = autoAccept ? "accepted" : "pending", reminder = ProjectReminder(doc) });
    }

    private JsonElement ResolveReminderViaInterface(bool callerTrustedProxy, JsonElement input)
    {
        if (!callerTrustedProxy)
            return Wire(new { status = "refused", refused = "denied", detail = "仅宿主受信确认可处理待收提醒。" });

        var id = OptionalText(input, "id")?.Trim() ?? "";
        var action = OptionalText(input, "action")?.Trim() ?? "";
        if (string.IsNullOrEmpty(id) || action is not ("accept" or "dismiss"))
            return Wire(new { status = "refused", refused = "bad_input", detail = "参数无效。" });

        var remFile = LoadReminders();
        var idx = remFile.Items.FindIndex(r => r.Id == id);
        if (idx < 0)
            return Wire(new { status = "not_found", refused = "not_found", detail = "该条提醒不存在或已被处理。" });

        var item = remFile.Items[idx];
        // Never let a stale workbench card delete an already-accepted/done reminder!
        if (item.Status != "pending")
            return Wire(new { status = "accepted", reminder = ProjectReminder(item) });

        var index = LoadIndex();
        if (action == "dismiss")
        {
            remFile.Items.RemoveAt(idx);
            WriteRemindersAtomic(remFile);
            index.Revision++;
            WriteIndexAtomic(index);
            WriteReadableExportsAtomic(index, remFile);
            return Wire(new { status = "dismissed" });
        }

        item.Status = "active";
        item.UpdatedAt = NowIso();
        WriteRemindersAtomic(remFile);
        index.Revision++;
        WriteIndexAtomic(index);
        WriteReadableExportsAtomic(index, remFile);
        return Wire(new { status = "accepted", reminder = ProjectReminder(item) });
    }

    private JsonElement ListUpcoming(JsonElement input)
    {
        var fromDateRaw = OptionalText(input, "fromDate")?.Trim();
        var fromDate = !string.IsNullOrEmpty(fromDateRaw) && DatePattern.IsMatch(fromDateRaw)
            ? fromDateRaw
            : DateTime.Now.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture);
        var days = Math.Clamp(OptionalInt(input, "days", 7), 1, 31);

        var index = LoadIndexForRead();
        var remFile = LoadRemindersForRead();
        var start = DateOnly.ParseExact(fromDate, "yyyy-MM-dd", CultureInfo.InvariantCulture);

        var dueToday = remFile.Items
            .Where(r => r.Status == "active" && ReminderMatchesDate(r, fromDate))
            .OrderBy(r => r.Time, StringComparer.Ordinal)
            .Select(ProjectReminder)
            .ToArray();

        var upcoming = new List<object>();
        for (var offset = 0; offset < days; offset++)
        {
            var dStr = start.AddDays(offset).ToString("yyyy-MM-dd", CultureInfo.InvariantCulture);
            foreach (var r in remFile.Items.Where(x => x.Status == "active" && ReminderMatchesDate(x, dStr)).OrderBy(x => x.Time, StringComparer.Ordinal))
            {
                if (upcoming.Count >= 30) break;
                upcoming.Add(new { matchDate = dStr, id = r.Id, title = r.Title, date = r.Date, time = r.Time, source = r.Source, sourceLabel = r.SourceLabel, recurrence = r.Recurrence });
            }
            if (upcoming.Count >= 30) break;
        }

        var pending = remFile.Items
            .Where(r => r.Status == "pending")
            .OrderByDescending(r => r.CreatedAt, StringComparer.Ordinal)
            .Select(ProjectReminder)
            .ToArray();

        index.Days.TryGetValue(fromDate, out var todayMeta);
        return Wire(new
        {
            date = fromDate,
            dueTodayCount = dueToday.Length,
            pendingCount = pending.Length,
            hasTodayJournal = todayMeta != null && (todayMeta.HasBody || todayMeta.MomentCount > 0),
            todayMomentCount = todayMeta?.MomentCount ?? 0,
            dueToday,
            upcoming,
            pending
        });
    }

    private JsonElement SearchJournalForAgent(JsonElement input)
    {
        var query = (OptionalText(input, "query") ?? "").Trim();
        var fromDate = OptionalText(input, "fromDate")?.Trim();
        var toDate = OptionalText(input, "toDate")?.Trim();
        var limit = Math.Clamp(OptionalInt(input, "limit", 5), 1, 10);
        if (!string.IsNullOrEmpty(fromDate) && !DatePattern.IsMatch(fromDate))
            return Wire(new { hits = Array.Empty<object>(), skippedSecret = 0 });
        if (!string.IsNullOrEmpty(toDate) && !DatePattern.IsMatch(toDate))
            return Wire(new { hits = Array.Empty<object>(), skippedSecret = 0 });

        var maxSens = (OptionalText(input, "maxSensitivity") ?? "public").Trim().ToLowerInvariant();
        var allowSecret = maxSens == "secret";

        var index = LoadIndexForRead();
        var candidates = index.Days.Values
            .Where(d => (d.HasBody || d.MomentCount > 0) &&
                        (string.IsNullOrEmpty(fromDate) || string.CompareOrdinal(d.Date, fromDate) >= 0) &&
                        (string.IsNullOrEmpty(toDate) || string.CompareOrdinal(d.Date, toDate) <= 0))
            .OrderByDescending(d => d.Date, StringComparer.Ordinal)
            .ToArray();

        var hits = new List<object>();
        var skippedSecret = 0;
        var monthCache = new Dictionary<string, MonthDoc>(StringComparer.Ordinal);
        var queryTerms = query.Length > 0
            ? query.Split((char[]?)null, StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries)
            : [];

        foreach (var meta in candidates)
        {
            var isSecret = NormalizeSensitivity(meta.Sensitivity) == "secret";
            if (isSecret && !allowSecret)
            {
                // R-4 §4: Count skipped high-sensitivity dates without leaking title or prose!
                skippedSecret++;
                continue;
            }
            var monthKey = meta.Date[..7];
            if (!monthCache.TryGetValue(monthKey, out var monthDoc))
            {
                monthDoc = LoadMonthForRead(monthKey);
                monthCache[monthKey] = monthDoc;
            }
            if (!monthDoc.Days.TryGetValue(meta.Date, out var day)) continue;

            var fullText = RenderDayPlainText(day);
            if (queryTerms.Length > 0)
            {
                var matches = queryTerms.Any(term =>
                    day.Date.Contains(term, StringComparison.OrdinalIgnoreCase) ||
                    day.Title.Contains(term, StringComparison.OrdinalIgnoreCase) ||
                    day.Tags.Any(t => t.Contains(term, StringComparison.OrdinalIgnoreCase)) ||
                    fullText.Contains(term, StringComparison.OrdinalIgnoreCase));
                if (!matches) continue;
            }

            var snippet = queryTerms.Length > 0
                ? ExtractSnippet(fullText, queryTerms[0], 300)
                : ClipRunes(fullText, 300);
            snippet = ClipUtf8(snippet, 960); // strictly <= 1 KiB per hit
            hits.Add(new
            {
                date = day.Date,
                title = string.IsNullOrWhiteSpace(day.Title) ? $"{day.Date} 日志" : day.Title,
                mood = day.Mood,
                tags = day.Tags.ToArray(),
                sensitivity = isSecret ? "secret" : "public",
                snippet,
                digest = day.Digest
            });
            if (hits.Count >= limit) break;
        }

        return Wire(new { hits, skippedSecret });
    }

    private JsonElement RecordMemoryLinkViaInterface(bool callerTrustedProxy, JsonElement input)
    {
        if (!callerTrustedProxy)
            return Wire(new { status = "refused", refused = "denied", detail = "仅宿主可回写记忆印记。" });

        var dateRaw = OptionalText(input, "date")?.Trim() ?? "";
        var memoryId = SanitizeInline(OptionalText(input, "memoryId") ?? "", 96);
        if (!DatePattern.IsMatch(dateRaw) || string.IsNullOrEmpty(memoryId))
            return Wire(new { status = "refused", refused = "bad_input", detail = "参数无效。" });

        var excerpt = SanitizeInline(OptionalText(input, "excerpt") ?? "", 200);
        var category = SanitizeInline(OptionalText(input, "category") ?? "context", 32);
        var momentId = OptionalText(input, "momentId")?.Trim();

        var index = LoadIndex();
        var monthDoc = LoadMonth(dateRaw[..7]);
        if (!monthDoc.Days.TryGetValue(dateRaw, out var day))
        {
            day = new DayDoc { Date = dateRaw, CreatedAt = NowIso() };
            monthDoc.Days[dateRaw] = day;
        }
        if (!day.MemoryLinks.Any(l => l.MemoryId == memoryId))
        {
            day.MemoryLinks.Add(new MemoryLinkDoc
            {
                MemoryId = memoryId,
                Excerpt = excerpt,
                Category = category,
                MomentId = string.IsNullOrEmpty(momentId) ? null : momentId,
                LinkedAt = NowIso()
            });
        }
        if (!string.IsNullOrEmpty(momentId))
        {
            var m = day.Moments.FirstOrDefault(x => x.Id == momentId);
            if (m != null) m.MemoryId = memoryId;
        }
        day.UpdatedAt = NowIso();
        day.Digest = ComputeDayDigest(day);
        index.Days[dateRaw] = BuildDaySummary(day);
        WriteMonthAtomic(monthDoc);
        index.Revision++;
        WriteIndexAtomic(index);

        return Wire(new { status = "ok", revision = index.Revision });
    }

    private static string FormatReminderBody(ReminderDoc r)
    {
        var sb = new StringBuilder();
        sb.Append(r.Date);
        if (!string.IsNullOrEmpty(r.Time)) sb.Append(' ').Append(r.Time);
        sb.Append(" · ").Append(r.Title);
        if (r.Recurrence != "none") sb.Append(" [重复: ").Append(r.Recurrence).Append(']');
        if (r.Status == "done") sb.Append(" [已完成]");
        if (!string.IsNullOrWhiteSpace(r.Notes)) sb.Append('\n').Append(r.Notes);
        return sb.ToString();
    }

    private static string ReminderDigest(ReminderDoc r) =>
        Convert.ToHexStringLower(SHA256.HashData(Encoding.UTF8.GetBytes($"{r.Id}|{r.Date}|{r.Time}|{r.Title}|{r.Notes}|{r.Status}|{r.Recurrence}")));

    private static string ContentDigest(string title, string body) =>
        Convert.ToHexStringLower(SHA256.HashData(Encoding.UTF8.GetBytes(title + "\n---\n" + body)));

    private static int CountCodePoints(string text)
    {
        var count = 0;
        foreach (var _ in text.EnumerateRunes()) count++;
        return count;
    }

    private static (string Slice, int Start, int End, int TotalLength, int? NextStart) SliceByCodePoints(
        string text, int startCp, int? endCp, int maxUtf8Bytes)
    {
        var total = CountCodePoints(text);
        if (startCp >= total) return ("", total, total, total, null);
        var limitCp = endCp.HasValue ? Math.Min(endCp.Value, total) : total;
        var sb = new StringBuilder();
        var idx = 0;
        var actualEnd = startCp;
        var bytes = 0;
        foreach (var rune in text.EnumerateRunes())
        {
            if (idx >= limitCp) break;
            if (idx >= startCp)
            {
                var s = rune.ToString();
                var b = Encoding.UTF8.GetByteCount(s);
                if (bytes + b > maxUtf8Bytes && actualEnd > startCp) break;
                sb.Append(s);
                bytes += b;
                actualEnd = idx + 1;
            }
            idx++;
        }
        int? next = actualEnd < total ? actualEnd : null;
        return (sb.ToString(), startCp, actualEnd, total, next);
    }
}
