using Longe.Agent.Core.References;
using System.Collections.Frozen;
using System.Text.Json;
using System.Text.RegularExpressions;

namespace Longe.Agent.Core.Team;

// M13 Team R-3, S-3, A-2.
// Allowlist-based local snippet materializer and host-side privacy validator.
// Strips local absolute paths, private sessionId/memoryId, sensitivity tags, and local tags.
// Always stamps honest attribution ("由 <成员> 从本机摘录提交").

public interface ITeamUriScanner
{
    IReadOnlyList<(string RawUri, string Kind)> ScanUris(string text);
}

public sealed record LocalSnippetSource(
    string? DisplayTitle,
    string? ExcerptText,
    string? RawUri = null,
    string? AbsolutePath = null,
    string? SessionId = null,
    string? MemoryId = null,
    string? SensitivityTag = null,
    IReadOnlyList<string>? LocalTags = null);

public sealed record MaterializedSnippet(
    string DisplayTitle,
    string ExcerptText,
    string OriginKind,
    string SourceLabel);

public sealed record MaterializationResult(
    MaterializedSnippet Snippet,
    IReadOnlyList<string> StrippedFields);

public sealed record TeamRefValidationResult(
    bool Ok,
    string? ErrorCode,
    string? Detail,
    IReadOnlyList<MaterializedSnippet> AcceptedSnippets)
{
    public IReadOnlyList<ParsedReference> HostReferences { get; init; } = [];
}

public static partial class TeamSnippetMaterializer
{
    public const string LocalExcerptOriginKind = "local_excerpt";

    public static readonly FrozenSet<string> HostObjectKinds = new[]
    {
        "team-message",
        "team-file",
        "team-project"
    }.ToFrozenSet(StringComparer.Ordinal);

    // The extension registry belongs to the isolated team boundary only.
    private static readonly ReferenceRegistry TeamRegistry = ReferenceRegistry.Default.WithExtensions(
        HostObjectKinds.Select(kind => new ReferenceKindSpec(kind, "团队对象", $"longe://{kind}/",
            ReferenceScope.Project, "仅按成员当前权限读取本团队对象。", BuiltIn: false)));

    public static ParsedReference? ParseHostReference(string uri)
    {
        var parsed = ReferenceParser.ParseUri(uri, TeamRegistry);
        return parsed.Ok && parsed.Reference is { } item && HostObjectKinds.Contains(item.Kind) ? item : null;
    }

    public static readonly FrozenSet<string> AllowedSnippetJsonFields = new[]
    {
        "displayTitle",
        "excerptText",
        "originKind",
        "sourceLabel"
    }.ToFrozenSet(StringComparer.Ordinal);

    public static readonly FrozenSet<string> ForbiddenMetadataFields = new[]
    {
        "absolutePath",
        "localPath",
        "path",
        "filePath",
        "sessionId",
        "memoryId",
        "sensitivity",
        "sensitivityLevel",
        "sensitivityTag",
        "watermark",
        "localTags",
        "tags",
        "rawUri",
        "uri",
        "hostVerified",
        "verified",
        "callbackUrl",
        "reversePort",
        "memberEndpoint",
        "draft",
        "privateChat"
    }.ToFrozenSet(StringComparer.OrdinalIgnoreCase);

    public static readonly ITeamUriScanner DefaultUriScanner = new BasicTeamUriScanner();

    private sealed class BasicTeamUriScanner : ITeamUriScanner
    {
        public IReadOnlyList<(string RawUri, string Kind)> ScanUris(string text)
        {
            if (string.IsNullOrEmpty(text)) return [];
            var list = new List<(string RawUri, string Kind)>();
            foreach (Match m in LongeUriRegex().Matches(text))
            {
                list.Add((m.Value, ParseHostReference(m.Value)?.Kind ?? ""));
            }
            return list;
        }
    }

    public static TeamRefOrigin ClassifyKind(string? kind)
    {
        if (string.IsNullOrEmpty(kind)) return TeamRefOrigin.LocalUnknown;
        if (HostObjectKinds.Contains(kind)) return TeamRefOrigin.HostObject;
        return kind switch
        {
            "file" => TeamRefOrigin.LocalFile,
            "session" or "message" => TeamRefOrigin.LocalSession,
            "memory" => TeamRefOrigin.LocalMemory,
            _ => TeamRefOrigin.LocalUnknown
        };
    }

    public static bool ContainsAbsoluteLocalPath(string? text)
    {
        if (string.IsNullOrEmpty(text)) return false;
        return PosixHomePathRegex().IsMatch(text) ||
               PosixTempPathRegex().IsMatch(text) ||
               WindowsUserPathRegex().IsMatch(text) ||
               FileUriRegex().IsMatch(text);
    }

    public static string ExtractRelativeDisplayTitle(string? rawTitle, string? fallbackAbsolutePath = null)
    {
        var candidate = !string.IsNullOrWhiteSpace(rawTitle) ? rawTitle.Trim() : (fallbackAbsolutePath ?? "").Trim();
        if (candidate.StartsWith("file://", StringComparison.OrdinalIgnoreCase))
            candidate = candidate["file://".Length..];
        if (candidate.StartsWith("longe://", StringComparison.OrdinalIgnoreCase)) return "本机摘录";
        candidate = candidate.Replace('\\', '/').TrimEnd('/');
        var lastSlash = candidate.LastIndexOf('/');
        if (lastSlash >= 0 && lastSlash < candidate.Length - 1)
            candidate = candidate[(lastSlash + 1)..];
        else if (lastSlash >= 0)
            candidate = candidate.Trim('/');
        if (candidate.Length >= 2 && char.IsAsciiLetter(candidate[0]) && candidate[1] == ':')
            candidate = candidate[2..].TrimStart('/');
        candidate = RedactLocalPathsAndUris(candidate);
        if (candidate.Length > 120) candidate = candidate[..120];
        return string.IsNullOrWhiteSpace(candidate) ? "本机摘录" : candidate;
    }

    public static string RedactLocalPathsAndUris(string? text)
    {
        if (string.IsNullOrEmpty(text)) return "";
        var clean = FileUriRegex().Replace(text, "[已剥离本机路径]");
        clean = PosixHomePathRegex().Replace(clean, "[已剥离本机路径]");
        clean = PosixTempPathRegex().Replace(clean, "[已剥离本机路径]");
        clean = WindowsUserPathRegex().Replace(clean, "[已剥离本机路径]");

        clean = LongeUriRegex().Replace(clean, m =>
            ParseHostReference(m.Value) != null ? m.Value : "[本机引用已摘录]");
        return clean;
    }

    /// <summary>
    /// Member-side allowlist materializer (R-3). Drops all private metadata fields and returns
    /// both the sanitized wire snippet and the list of stripped metadata field names for preview UI.
    /// </summary>
    public static MaterializationResult Materialize(LocalSnippetSource source, string memberDisplayName)
    {
        ArgumentNullException.ThrowIfNull(source);
        var stripped = new List<string>();
        if (!string.IsNullOrEmpty(source.AbsolutePath) || ContainsAbsoluteLocalPath(source.DisplayTitle) || ContainsAbsoluteLocalPath(source.ExcerptText))
            stripped.Add("absolutePath");
        if (!string.IsNullOrEmpty(source.RawUri))
            stripped.Add("rawUri");
        if (!string.IsNullOrEmpty(source.SessionId))
            stripped.Add("sessionId");
        if (!string.IsNullOrEmpty(source.MemoryId))
            stripped.Add("memoryId");
        if (!string.IsNullOrEmpty(source.SensitivityTag))
            stripped.Add("sensitivityTag");
        if (source.LocalTags is { Count: > 0 })
            stripped.Add("localTags");

        // Materialized fields can repeat private metadata as visible text. Remove those values too.
        var withheld=new[] {source.SessionId,source.MemoryId,source.SensitivityTag,source.RawUri,source.AbsolutePath}
            .Concat(source.LocalTags ?? []).Where(x=>!string.IsNullOrWhiteSpace(x)).Distinct(StringComparer.Ordinal)
            .OrderByDescending(x=>x!.Length).Take(128).ToArray();
        if ((source.LocalTags?.Count ?? 0)>120) throw new TeamProtocolException("BAD_INPUT",400,"本机标签过多。");
        string Scrub(string value)
        {
            foreach (var token in withheld) value=value.Replace(token!,"[已剥离]",StringComparison.Ordinal);
            return RedactLocalPathsAndUris(value);
        }
        var title = Scrub(ExtractRelativeDisplayTitle(source.DisplayTitle, source.AbsolutePath));
        var body = Scrub((source.ExcerptText ?? "").Trim());
        if (body.Length > 8000) body = body[..8000];
        var label = TeamHostPolicy.FormatHonestExcerptLabel(memberDisplayName);
        return new MaterializationResult(
            new MaterializedSnippet(title, body, LocalExcerptOriginKind, label),
            stripped);
    }

    /// <summary>
    /// Serializes a materialized snippet strictly via allowlist fields (never emits private metadata).
    /// </summary>
    public static string SerializeAllowlistJson(MaterializedSnippet snippet)
    {
        ArgumentNullException.ThrowIfNull(snippet);
        using var stream = new MemoryStream();
        using (var writer = new Utf8JsonWriter(stream))
        {
            writer.WriteStartObject();
            writer.WriteString("displayTitle", snippet.DisplayTitle);
            writer.WriteString("excerptText", snippet.ExcerptText);
            writer.WriteString("originKind", LocalExcerptOriginKind);
            writer.WriteString("sourceLabel", snippet.SourceLabel);
            writer.WriteEndObject();
        }
        return System.Text.Encoding.UTF8.GetString(stream.ToArray());
    }

    /// <summary>
    /// Host-side strict validation (R-3). Rejects unmaterialized local URIs anywhere in the text
    /// or snippet body, rejects non-allowlist metadata fields, and overwrites sourceLabel from
    /// the authenticated author identity.
    /// </summary>
    public static TeamRefValidationResult ValidateSubmission(
        string? bodyText,
        IReadOnlyList<JsonElement>? snippetObjects,
        string authenticatedAuthorName,
        ITeamUriScanner? scanner = null)
    {
        IEnumerable<(string RawUri,string Kind)> Scan(string value) =>
            scanner==null ? DefaultUriScanner.ScanUris(value) : DefaultUriScanner.ScanUris(value).Concat(scanner.ScanUris(value));
        var references = new Dictionary<string, ParsedReference>(StringComparer.Ordinal);
        bool ValidReference(string rawUri, string kind)
        {
            if (ParseHostReference(rawUri) is not { } parsed || kind != parsed.Kind ||
                TeamHostPolicy.CheckReference(ClassifyKind(kind), TeamMaterialization.Unmaterialized)
                    != TeamSubmitRefDecision.AllowHostRef)
                return false;
            references.TryAdd(rawUri, parsed);
            return true;
        }
        if (!string.IsNullOrEmpty(bodyText))
        {
            if (ContainsAbsoluteLocalPath(bodyText))
                return new TeamRefValidationResult(false,"UNSANITIZED_SNIPPET","请先去掉本机路径。",[]);
            foreach (var (uri, kind) in Scan(bodyText))
            {
                if (!ValidReference(uri, kind))
                {
                    return new TeamRefValidationResult(
                        Ok: false,
                        ErrorCode: "UNMATERIALIZED_LOCAL_URI",
                        Detail: "提交包含未物化的本机引用。",
                        AcceptedSnippets: []);
                }
            }
        }

        var accepted = new List<MaterializedSnippet>();
        if (snippetObjects is { Count: > 0 })
        {
            foreach (var el in snippetObjects)
            {
                if (el.ValueKind != JsonValueKind.Object)
                    return new TeamRefValidationResult(false, "UNSANITIZED_SNIPPET", "摘录必须是 JSON 对象。", []);

                string? displayTitle = null;
                string? excerptText = null;
                var fields = new HashSet<string>(StringComparer.Ordinal);
                foreach (var prop in el.EnumerateObject())
                {
                    if (!fields.Add(prop.Name) || !AllowedSnippetJsonFields.Contains(prop.Name) || ForbiddenMetadataFields.Contains(prop.Name))
                    {
                        return new TeamRefValidationResult(
                            Ok: false,
                            ErrorCode: "UNSANITIZED_SNIPPET",
                            Detail: "摘录字段重复或包含禁止上送的本机私有字段。",
                            AcceptedSnippets: []);
                    }
                    if (prop.Value.ValueKind!=JsonValueKind.String)
                        return new TeamRefValidationResult(false,"UNSANITIZED_SNIPPET","摘录字段应为文字。",[]);
                    if (prop.Name == "displayTitle" && prop.Value.ValueKind == JsonValueKind.String)
                        displayTitle = prop.Value.GetString();
                    if (prop.Name == "excerptText" && prop.Value.ValueKind == JsonValueKind.String)
                        excerptText = prop.Value.GetString();
                    if (prop.Name == "originKind" && prop.Value.ValueKind == JsonValueKind.String)
                    {
                        var origin = prop.Value.GetString();
                        if (!string.Equals(origin, LocalExcerptOriginKind, StringComparison.Ordinal))
                            return new TeamRefValidationResult(false, "UNSANITIZED_SNIPPET", "摘录来源类型只能为 local_excerpt。", []);
                    }
                }

                if (string.IsNullOrWhiteSpace(displayTitle) || string.IsNullOrWhiteSpace(excerptText) ||
                    displayTitle.Length>120 || excerptText.Length>8000)
                    return new TeamRefValidationResult(false, "UNSANITIZED_SNIPPET", "摘录必须包含可见标题与正文。", []);

                if (ContainsAbsoluteLocalPath(displayTitle) || ContainsAbsoluteLocalPath(excerptText))
                {
                    return new TeamRefValidationResult(
                        Ok: false,
                        ErrorCode: "UNSANITIZED_SNIPPET",
                        Detail: "摘录中仍包含本机绝对路径，已拒收。",
                        AcceptedSnippets: []);
                }

                foreach (var (uri, kind) in Scan(displayTitle))
                {
                    if (!ValidReference(uri, kind))
                        return new TeamRefValidationResult(false, "UNMATERIALIZED_LOCAL_URI", "摘录标题包含未物化的本机引用。", []);
                }
                foreach (var (uri, kind) in Scan(excerptText))
                {
                    if (!ValidReference(uri, kind))
                        return new TeamRefValidationResult(false, "UNMATERIALIZED_LOCAL_URI", "摘录正文包含未物化的本机引用。", []);
                }

                // Always stamp honest attribution server-side from the authenticated member identity.
                accepted.Add(new MaterializedSnippet(
                    displayTitle.Trim(),
                    excerptText.Trim(),
                    LocalExcerptOriginKind,
                    TeamHostPolicy.FormatHonestExcerptLabel(authenticatedAuthorName)));
            }
        }

        return new TeamRefValidationResult(true, null, null, accepted) { HostReferences = references.Values.ToArray() };
    }

    [GeneratedRegex(@"(?i:longe)://[^\s\]\)>""'，。；、！？）】]*")]
    private static partial Regex LongeUriRegex();

    [GeneratedRegex(@"(?<![A-Za-z0-9_/:.-])/(?:Users|home|tmp|private|opt|var|Volumes|etc|root|srv|mnt|usr|Applications|Library)/[^\s\""'<>\\]+")]
    private static partial Regex PosixHomePathRegex();

    [GeneratedRegex(@"(?<![\w/:.-])/(?!/)(?:[^\s/<>]+/)+[^\s\""'<>\\]+")]
    private static partial Regex PosixTempPathRegex();

    [GeneratedRegex(@"(?<![A-Za-z0-9])(?:[A-Za-z]:[\\/]|\\\\)[^\s\""'<>]+", RegexOptions.IgnoreCase)]
    private static partial Regex WindowsUserPathRegex();

    [GeneratedRegex(@"file://[^\s\""'<>]+", RegexOptions.IgnoreCase)]
    private static partial Regex FileUriRegex();
}
