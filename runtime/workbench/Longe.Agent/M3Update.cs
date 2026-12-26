using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.RegularExpressions;
using Longe.LocalStorage;

namespace Longe.Agent;

// Workbench R-14, R-62, S-22 (#47). Matches Formal/M3Update.lean exactly.
public enum PackageKind { Skill, Tutorial }

public enum PackageIntegrity
{
    AllOk,
    BadSigOrSource,
    BadDigest,
    BadFormat,
    BadAssets,
    BadGrid
}

public enum M3UpdateOutcome
{
    Activate,
    AwaitPermissionConfirm,
    Reject,
    Rollback
}

public enum TaskBasisStatus
{
    ExactActive,
    ExactArchived,
    MissingGap
}

public sealed record M3UpdateDecisionInput(
    PackageKind Kind,
    PackageIntegrity Integrity,
    bool AddsPermissionOrEgress,
    bool PermissionConfirmed,
    bool UserAccepted,
    bool Interrupted);

public sealed record ProtectedAssetDigests(
    string CustomContentDigest,
    string OldTasksDigest,
    string CompletedExercisesDigest,
    string ProjectDecisionsDigest);

public static class M3UpdateRules
{
    public static M3UpdateOutcome Evaluate(M3UpdateDecisionInput input)
    {
        if (input.Integrity != PackageIntegrity.AllOk) return M3UpdateOutcome.Reject;
        if (!input.UserAccepted) return M3UpdateOutcome.Reject;
        if (input.AddsPermissionOrEgress && !input.PermissionConfirmed)
            return M3UpdateOutcome.AwaitPermissionConfirm;
        if (input.Interrupted) return M3UpdateOutcome.Rollback;
        return M3UpdateOutcome.Activate;
    }

    public static int ApplyVersion(int activeVersion, int candidateVersion, M3UpdateDecisionInput input) =>
        Evaluate(input) == M3UpdateOutcome.Activate ? candidateVersion : activeVersion;

    // R-62. Revoking tool authorization dominates even if the user restores an older version.
    public static bool EffectivePermission(bool toolGranted, bool versionRequiresPerm, bool restoredOld) =>
        toolGranted && versionRequiresPerm;

    // R-14, R-62. Look up a task's pinned original basis; never substitute the active version.
    public static TaskBasisStatus ResolveTaskBasis(bool matchesActive, bool matchesArchived) =>
        matchesActive ? TaskBasisStatus.ExactActive :
        matchesArchived ? TaskBasisStatus.ExactArchived :
        TaskBasisStatus.MissingGap;

    public static ProtectedAssetDigests PreserveAssets(ProtectedAssetDigests assets, M3UpdateDecisionInput _) => assets;
}

public sealed record M3PackageFile(string Path, string Sha256, string Content);

public sealed record M3SkillEntry(string Id, string Label, string Version, string Digest, string[] Outputs);

public sealed record M3SkillPackage(
    string Version,
    string Source,
    string SemanticFormat,
    string[] RequiredTools,
    string[] AddedPermissions,
    string[] AddedEgress,
    M3SkillEntry[] Skills,
    M3PackageFile[] Files,
    string Signature)
{
    public string ComputeManifestDigest() => Wire.Digest(new
    {
        kind = "skill",
        Version,
        Source,
        SemanticFormat,
        requiredTools = RequiredTools.Order(StringComparer.Ordinal).ToArray(),
        addedPermissions = AddedPermissions.Order(StringComparer.Ordinal).ToArray(),
        addedEgress = AddedEgress.Order(StringComparer.Ordinal).ToArray(),
        skills = Skills.OrderBy(s => s.Id, StringComparer.Ordinal).ToArray(),
        files = Files.OrderBy(f => f.Path, StringComparer.Ordinal).Select(f => new { f.Path, f.Sha256 }).ToArray()
    });

    public byte[] DescriptorBytes() => Wire.Utf8.GetBytes("longe/m3-skill-pack/" + ComputeManifestDigest());
}

public sealed record M3TutorialChapter(string Id, string Title, string File);

public sealed record M3MeetingGridSpec(int[] ZeroGapAllowed, int[] TenGapAllowed);

public sealed record M3TutorialPackage(
    string Version,
    string Source,
    string CompatibleSkillFormat,
    string[] AddedPermissions,
    string[] AddedEgress,
    M3TutorialChapter[] Chapters,
    M3PackageFile[] Files,
    M3MeetingGridSpec? MeetingGrid = null,
    bool XpRedistributionBlocked = true)
{
    public string ComputeManifestDigest() => Wire.Digest(new
    {
        kind = "tutorial",
        Version,
        Source,
        CompatibleSkillFormat,
        addedPermissions = AddedPermissions.Order(StringComparer.Ordinal).ToArray(),
        addedEgress = AddedEgress.Order(StringComparer.Ordinal).ToArray(),
        chapters = Chapters.Select(c => new { c.Id, c.Title, c.File }).ToArray(),
        files = Files.OrderBy(f => f.Path, StringComparer.Ordinal).Select(f => new { f.Path, f.Sha256 }).ToArray(),
        meetingGrid = MeetingGrid
    });
}

public sealed record M3TaskRecord(
    string TaskId,
    string Label,
    string SkillVersion,
    string SkillDigest,
    string TutorialVersion,
    string TutorialDigest,
    string[] Chapters,
    string SemanticBaseline,
    string RecordedResult,
    DateTimeOffset CreatedAt);

public sealed record M3TaskBasisReport(
    string TaskId,
    string Label,
    TaskBasisStatus SkillStatus,
    TaskBasisStatus TutorialStatus,
    string SkillVersion,
    string SkillDigest,
    string TutorialVersion,
    string TutorialDigest,
    string[] Chapters,
    string SemanticBaseline,
    string RecordedResult,
    bool SilentlySwapped,
    bool RerunTriggered,
    bool Resent,
    string Message);

public sealed record M3UpdateAuditEntry(
    PackageKind Kind,
    string CandidateVersion,
    string PreviousVersion,
    string ActiveAfterVersion,
    M3UpdateOutcome Outcome,
    string ReasonCode,
    string Message,
    int SideEffectWrites,
    bool AssetsUnchanged,
    DateTimeOffset At);

public sealed record M3UpdateDiff(
    PackageKind Kind,
    string FromVersion,
    string ToVersion,
    string[] AddedItems,
    string[] RemovedItems,
    string[] ChangedItems,
    string[] AddedPermissions,
    string[] AddedEgress,
    bool RequiresPermissionConfirm,
    bool RequiresDesktopRestart,
    PackageIntegrity Integrity,
    string? ErrorCode,
    string? ErrorMessage);

public sealed record M3UpdateResult(
    M3UpdateOutcome Outcome,
    string ActiveVersion,
    string PreviousVersion,
    string? ErrorCode,
    string Message,
    M3UpdateDiff Diff,
    bool AssetsUnchanged,
    bool RequiresDesktopRestart,
    Dictionary<string, double> RetainedProgress,
    string[] DroppedProgressChapters);

/// <summary>
/// S-22 / R-14 / R-62 (#47). Manages independent versioned skill and tutorial packages,
/// ECDSA P-256 signature verification against a pinned publisher key, fault rollback,
/// task basis pinning, chapter-ID reading progress, protected asset digests, and
/// monotonic tool revocation. No private XP docs are bundled (#40 / 待裁定 8).
/// </summary>
public sealed partial class M3UpdateService
{
    public const string DefaultTutorialSource = "longe://builtin-help/v1";
    public const string DefaultSemanticFormat = "longe-semantics/1";
    public const string DefaultXpBlockNote = "#40 / 待裁定 8：XP 公开教程再分发许可未裁定，内置教程仅含 Longe 自有内容。";

    private sealed class PersistedState
    {
        public M3SkillPackage? ActiveSkill { get; set; }
        public List<M3SkillPackage> ArchivedSkills { get; set; } = [];
        public M3TutorialPackage? ActiveTutorial { get; set; }
        public List<M3TutorialPackage> ArchivedTutorials { get; set; } = [];
        public List<M3TaskRecord> Tasks { get; set; } = [];
        public Dictionary<string, double> ReadingProgress { get; set; } = new(StringComparer.Ordinal);
        public Dictionary<string, bool> ToolAuthorizations { get; set; } = new(StringComparer.Ordinal);
        public ProtectedAssetDigests? BaselineAssets { get; set; }
        public List<M3UpdateAuditEntry> History { get; set; } = [];
        public bool SkillRestoredOld { get; set; }
    }

    private static readonly Regex ImagePattern = ImageRegex();
    private static readonly Regex AnchorPattern = AnchorRegex();
    private static readonly int[] ExpectedZeroOffsets = [0, 9, 10];
    private static readonly int[] ExpectedTenOffsets = [10];

    [GeneratedRegex(@"!\[[^\]]*\]\(([^)#\s]+)\)", RegexOptions.CultureInvariant)]
    private static partial Regex ImageRegex();

    [GeneratedRegex(@"(?<!!)\[[^\]]*\]\(#([^)\s]+)\)", RegexOptions.CultureInvariant)]
    private static partial Regex AnchorRegex();

    private readonly object sync = new();
    private readonly string stateFile;
    private readonly byte[] trustedPublisherPublicKey;
    private readonly string allowedTutorialSource;
    private readonly string supportedSemanticFormat;
    private readonly HashSet<string> supportedTools;
    private readonly TimeProvider time;
    private PersistedState state;

    public M3UpdateService(
        string storeDir,
        byte[] trustedPublisherPublicKey,
        string allowedTutorialSource = DefaultTutorialSource,
        string supportedSemanticFormat = DefaultSemanticFormat,
        IEnumerable<string>? supportedTools = null,
        M3SkillPackage? initialSkill = null,
        M3TutorialPackage? initialTutorial = null,
        TimeProvider? clock = null)
    {
        var dir = Wire.Absolute(storeDir);
        OwnerOnlyPath.EnsureDirectory(dir);
        stateFile = Path.Combine(dir, "m3-packages-state.json");
        this.trustedPublisherPublicKey = [.. trustedPublisherPublicKey];
        this.allowedTutorialSource = allowedTutorialSource;
        this.supportedSemanticFormat = supportedSemanticFormat;
        this.supportedTools = new(supportedTools ?? ["read_file", "search", "edit_file"], StringComparer.Ordinal);
        time = clock ?? TimeProvider.System;
        state = LoadOrInit(initialSkill, initialTutorial);
        foreach (var tool in this.supportedTools)
            state.ToolAuthorizations.TryAdd(tool, true);
    }

    public static string SignSkillPackage(ECDsa signer, M3SkillPackage package)
    {
        var sig = signer.SignData(
            package.DescriptorBytes(),
            HashAlgorithmName.SHA256,
            DSASignatureFormat.IeeeP1363FixedFieldConcatenation);
        return Convert.ToBase64String(sig);
    }

    public static M3PackageFile MakeFile(string path, string content) =>
        new(path, Wire.Hash(Wire.Utf8.GetBytes(content)), content);

    public static M3SkillPackage BuildBundledSkillPackage(ECDsa signer, string version = "0.2.0",
        string[]? requiredTools = null, string[]? addedPermissions = null, string[]? addedEgress = null,
        string semanticFormat = DefaultSemanticFormat, string? extraNote = null)
    {
        var entries = SkillCatalog.Bundled.Select(s =>
            new M3SkillEntry(s.Id, s.Label, version,
                extraNote == null ? s.Digest : Wire.Hash(Wire.Utf8.GetBytes(s.Digest + "\n" + extraNote)),
                s.Outputs)).ToArray();
        var files = entries.Select(s =>
            MakeFile($"skills/{s.Id}/SKILL.md", $"# {s.Label}\n\nversion: {version}\ndigest: {s.Digest}\n{extraNote ?? ""}")).ToArray();
        var unsigned = new M3SkillPackage(
            version,
            "longe://bundled-skills",
            semanticFormat,
            requiredTools ?? ["read_file"],
            addedPermissions ?? [],
            addedEgress ?? [],
            entries,
            files,
            "");
        return unsigned with { Signature = SignSkillPackage(signer, unsigned) };
    }

    public static M3TutorialPackage BuildBuiltinTutorialPackage(
        string version = "1.0.0",
        string source = DefaultTutorialSource,
        string compatibleSkillFormat = DefaultSemanticFormat,
        string[]? addedPermissions = null,
        string[]? addedEgress = null,
        M3MeetingGridSpec? meetingGrid = null,
        bool includeBrokenAsset = false,
        string? extraChapterId = null,
        string? extraChapterTitle = null)
    {
        var chapters = new List<M3TutorialChapter>
        {
            new("start", "第一次使用 Longe", "chapters/start.md"),
            new("update", "升级与恢复", "chapters/update.md"),
            new("access", "权限与运行状态", "chapters/access.md"),
            new("data", "导出数据与重装", "chapters/data.md"),
            new("pending", "操作结果待核对", "chapters/pending.md"),
            new("agent", "使用 Longe Agent 工作台", "chapters/agent.md"),
            new("terms", "从用词到验收", "chapters/terms.md"),
            new("lesson", "会议室练习", "chapters/lesson.md"),
        };
        if (!string.IsNullOrWhiteSpace(extraChapterId))
            chapters.Add(new(extraChapterId, extraChapterTitle ?? extraChapterId, $"chapters/{extraChapterId}.md"));

        var files = new List<M3PackageFile>
        {
            MakeFile("chapters/start.md", "# 第一次使用 Longe\n\nLonge 自有内置帮助（" + version + "）。\n"),
            MakeFile("chapters/update.md", "# 升级与恢复\n\n分别更新技能与教程。\n"),
            MakeFile("chapters/access.md", "# 权限与运行状态\n\n权限变化须明确确认。\n"),
            MakeFile("chapters/data.md", "# 导出数据与重装\n\n主动卸载后不自动装回。\n"),
            MakeFile("chapters/pending.md", "# 操作结果待核对\n\n按原请求号核对。\n"),
            MakeFile("chapters/agent.md", "# 使用 Longe Agent 工作台\n\n默认权限下逐次批准。\n"),
            MakeFile("chapters/terms.md", "# 从用词到验收\n\n[进入练习](#lesson)\n"),
            MakeFile("chapters/lesson.md",
                includeBrokenAsset
                    ? "# 会议室练习\n\n![缺失配图](assets/missing.svg)\n\n[坏链](#non-existent)\n"
                    : "# 会议室练习\n\n![离线示意图](assets/meeting.svg)\n\n[回到术语](#terms)\n"),
            MakeFile("chapters/assets/meeting.svg", "<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 10 10\"></svg>")
        };
        if (!string.IsNullOrWhiteSpace(extraChapterId))
            files.Add(MakeFile($"chapters/{extraChapterId}.md", $"# {extraChapterTitle ?? extraChapterId}\n\n内置更新补充章节（不含 XP 私有正文）。\n"));

        return new(
            version,
            source,
            compatibleSkillFormat,
            addedPermissions ?? [],
            addedEgress ?? [],
            [.. chapters],
            [.. files],
            meetingGrid ?? new M3MeetingGridSpec(ExpectedZeroOffsets, ExpectedTenOffsets),
            XpRedistributionBlocked: true);
    }

    private PersistedState LoadOrInit(M3SkillPackage? initialSkill, M3TutorialPackage? initialTutorial)
    {
        if (LocalPathProbe.InspectKind(stateFile) == LocalPathEntryKind.RegularFile)
        {
            var bytes = Wire.Read(stateFile, 2 * 1024 * 1024);
            var loaded = JsonSerializer.Deserialize<PersistedState>(bytes, Wire.Json);
            if (loaded != null) return loaded;
        }
        var fresh = new PersistedState
        {
            ActiveSkill = initialSkill,
            ActiveTutorial = initialTutorial,
        };
        Save(fresh);
        return fresh;
    }

    private void Save(PersistedState value)
    {
        var bytes = JsonSerializer.SerializeToUtf8Bytes(value, Wire.Json);
        Wire.Write(stateFile, bytes);
    }

    public object Snapshot()
    {
        lock (sync)
        {
            var skill = state.ActiveSkill;
            var tutorial = state.ActiveTutorial;
            var effectiveTools = (skill?.RequiredTools ?? []).ToDictionary(
                t => t,
                t => M3UpdateRules.EffectivePermission(
                    state.ToolAuthorizations.GetValueOrDefault(t, false),
                    versionRequiresPerm: true,
                    restoredOld: state.SkillRestoredOld),
                StringComparer.Ordinal);
            return new
            {
                xpRedistributionBlocked = DefaultXpBlockNote,
                activeSkill = skill == null ? null : new
                {
                    skill.Version,
                    skill.Source,
                    skill.SemanticFormat,
                    manifestDigest = skill.ComputeManifestDigest(),
                    skill.RequiredTools,
                    skill.AddedPermissions,
                    skill.AddedEgress,
                    skills = skill.Skills.Select(s => new { s.Id, s.Label, s.Version, s.Digest })
                },
                archivedSkillVersions = state.ArchivedSkills.Select(s => s.Version).ToArray(),
                activeTutorial = tutorial == null ? null : new
                {
                    tutorial.Version,
                    tutorial.Source,
                    tutorial.CompatibleSkillFormat,
                    manifestDigest = tutorial.ComputeManifestDigest(),
                    chapters = tutorial.Chapters,
                    tutorial.XpRedistributionBlocked
                },
                archivedTutorialVersions = state.ArchivedTutorials.Select(t => t.Version).ToArray(),
                readingProgress = new Dictionary<string, double>(state.ReadingProgress, StringComparer.Ordinal),
                toolAuthorizations = new Dictionary<string, bool>(state.ToolAuthorizations, StringComparer.Ordinal),
                effectiveToolPermissions = effectiveTools,
                skillRestoredOld = state.SkillRestoredOld,
                baselineAssets = state.BaselineAssets,
                tasks = state.Tasks.Select(ResolveTaskLocked).ToArray(),
                history = state.History.ToArray()
            };
        }
    }

    public void RecordBaselineAssets(ProtectedAssetDigests assets)
    {
        lock (sync)
        {
            state.BaselineAssets = assets;
            Save(state);
        }
    }

    public bool CheckAssetsUnchanged(ProtectedAssetDigests current)
    {
        lock (sync) return state.BaselineAssets == null || state.BaselineAssets == current;
    }

    public void SetReadingProgress(string chapterId, double progress)
    {
        lock (sync)
        {
            if (string.IsNullOrWhiteSpace(chapterId) || double.IsNaN(progress) || double.IsInfinity(progress))
                throw new DeskError("BAD_INPUT");
            state.ReadingProgress[chapterId] = Math.Clamp(progress, 0, 1);
            Save(state);
        }
    }

    public void SetToolAuthorization(string toolName, bool granted)
    {
        lock (sync)
        {
            if (string.IsNullOrWhiteSpace(toolName)) throw new DeskError("BAD_INPUT");
            state.ToolAuthorizations[toolName] = granted;
            Save(state);
        }
    }

    public bool IsToolEffectivelyAllowed(string toolName)
    {
        lock (sync)
        {
            var required = state.ActiveSkill?.RequiredTools.Contains(toolName, StringComparer.Ordinal) ?? false;
            return M3UpdateRules.EffectivePermission(
                state.ToolAuthorizations.GetValueOrDefault(toolName, false),
                required,
                state.SkillRestoredOld);
        }
    }

    public M3TaskRecord StartTask(string taskId, string label, string semanticBaseline, string[]? chapters = null,
        string recordedResult = "已记录原始结果")
    {
        lock (sync)
        {
            if (string.IsNullOrWhiteSpace(taskId) || string.IsNullOrWhiteSpace(label))
                throw new DeskError("BAD_INPUT");
            if (state.ActiveSkill == null || state.ActiveTutorial == null)
                throw new DeskError("NOT_FOUND");
            var record = new M3TaskRecord(
                taskId,
                label,
                state.ActiveSkill.Version,
                state.ActiveSkill.ComputeManifestDigest(),
                state.ActiveTutorial.Version,
                state.ActiveTutorial.ComputeManifestDigest(),
                chapters ?? state.ActiveTutorial.Chapters.Select(c => c.Id).ToArray(),
                semanticBaseline,
                recordedResult,
                time.GetUtcNow());
            state.Tasks.RemoveAll(t => t.TaskId == taskId);
            state.Tasks.Add(record);
            Save(state);
            return record;
        }
    }

    public M3TaskBasisReport ResolveTask(string taskId)
    {
        lock (sync)
        {
            var record = state.Tasks.FirstOrDefault(t => t.TaskId == taskId) ?? throw new DeskError("NOT_FOUND");
            return ResolveTaskLocked(record);
        }
    }

    private M3TaskBasisReport ResolveTaskLocked(M3TaskRecord task)
    {
        var activeSkillDigest = state.ActiveSkill?.ComputeManifestDigest();
        var archivedSkillMatch = state.ArchivedSkills.Any(s => s.ComputeManifestDigest() == task.SkillDigest);
        var skillStatus = M3UpdateRules.ResolveTaskBasis(activeSkillDigest == task.SkillDigest, archivedSkillMatch);

        var activeTutDigest = state.ActiveTutorial?.ComputeManifestDigest();
        var archivedTutMatch = state.ArchivedTutorials.Any(t => t.ComputeManifestDigest() == task.TutorialDigest);
        var tutStatus = M3UpdateRules.ResolveTaskBasis(activeTutDigest == task.TutorialDigest, archivedTutMatch);

        var missing = new List<string>();
        if (skillStatus == TaskBasisStatus.MissingGap) missing.Add($"技能原版 {task.SkillVersion}（{task.SkillDigest[..8]}）");
        if (tutStatus == TaskBasisStatus.MissingGap) missing.Add($"教程原版 {task.TutorialVersion}（{task.TutorialDigest[..8]}）");
        var message = missing.Count > 0
            ? $"缺少原版本：{string.Join("、", missing)}。历史仍可核对原始摘要与已记录结果，不会静默换版、重发或重跑。"
            : $"可完整核对原始依据：技能 {task.SkillVersion}（{task.SkillDigest[..8]}），教程 {task.TutorialVersion}（{task.TutorialDigest[..8]}）。";
        return new M3TaskBasisReport(
            task.TaskId, task.Label, skillStatus, tutStatus,
            task.SkillVersion, task.SkillDigest, task.TutorialVersion, task.TutorialDigest,
            task.Chapters, task.SemanticBaseline, task.RecordedResult,
            SilentlySwapped: false, RerunTriggered: false, Resent: false, message);
    }

    public void RemoveArchivedVersion(PackageKind kind, string version)
    {
        lock (sync)
        {
            if (kind == PackageKind.Skill)
                state.ArchivedSkills.RemoveAll(s => s.Version == version);
            else
                state.ArchivedTutorials.RemoveAll(t => t.Version == version);
            Save(state);
        }
    }

    private static (bool Ok, string? ErrorCode, string? ErrorMessage) VerifyFiles(M3PackageFile[] files)
    {
        var seen = new HashSet<string>(StringComparer.Ordinal);
        foreach (var file in files)
        {
            if (string.IsNullOrWhiteSpace(file.Path) || file.Path.StartsWith('/') || file.Path.Contains("..") ||
                file.Path.Contains('\\') || !seen.Add(file.Path))
                return (false, "BAD_PATH", $"包内文件路径非法或重复：{file.Path}");
            var actual = Wire.Hash(Wire.Utf8.GetBytes(file.Content ?? ""));
            if (!string.Equals(actual, file.Sha256, StringComparison.OrdinalIgnoreCase))
                return (false, "DIGEST_MISMATCH", $"文件摘要不符：{file.Path}");
        }
        return (true, null, null);
    }

    private bool VerifySignature(M3SkillPackage pkg)
    {
        if (string.IsNullOrWhiteSpace(pkg.Signature)) return false;
        byte[] sig;
        try { sig = Convert.FromBase64String(pkg.Signature); }
        catch (FormatException) { return false; }
        try
        {
            using var ecdsa = ECDsa.Create();
            ecdsa.ImportSubjectPublicKeyInfo(trustedPublisherPublicKey, out _);
            return ecdsa.VerifyData(
                pkg.DescriptorBytes(),
                sig,
                HashAlgorithmName.SHA256,
                DSASignatureFormat.IeeeP1363FixedFieldConcatenation);
        }
        catch (CryptographicException) { return false; }
    }

    private (PackageIntegrity Integrity, string? Code, string? Message) InspectSkill(M3SkillPackage pkg)
    {
        if (!VerifySignature(pkg))
            return (PackageIntegrity.BadSigOrSource, "BAD_SIGNATURE", "技能包签名校验失败，已保留原版。");
        var filesOk = VerifyFiles(pkg.Files);
        if (!filesOk.Ok)
            return (PackageIntegrity.BadDigest, filesOk.ErrorCode, filesOk.ErrorMessage);
        if (pkg.SemanticFormat != supportedSemanticFormat ||
            pkg.RequiredTools.Any(t => !supportedTools.Contains(t)))
            return (PackageIntegrity.BadFormat, "FORMAT_INCOMPATIBLE",
                $"技能包格式或所需工具不兼容（需要 {pkg.SemanticFormat}，工具 {string.Join(", ", pkg.RequiredTools)}）。");
        if (pkg.Skills.Length == 0 || pkg.Skills.Any(s => string.IsNullOrWhiteSpace(s.Id) || s.Digest.Length != 64))
            return (PackageIntegrity.BadDigest, "DIGEST_MISMATCH", "技能条目摘要无效。");
        return (PackageIntegrity.AllOk, null, null);
    }

    private (PackageIntegrity Integrity, string? Code, string? Message) InspectTutorial(M3TutorialPackage pkg)
    {
        if (pkg.Source != allowedTutorialSource)
            return (PackageIntegrity.BadSigOrSource, "BAD_SOURCE", $"教程来源不在允许范围内：{pkg.Source}");
        var filesOk = VerifyFiles(pkg.Files);
        if (!filesOk.Ok)
            return (PackageIntegrity.BadDigest, filesOk.ErrorCode, filesOk.ErrorMessage);
        if (pkg.CompatibleSkillFormat != supportedSemanticFormat)
            return (PackageIntegrity.BadFormat, "FORMAT_INCOMPATIBLE",
                $"教程兼容格式不匹配（需要 {pkg.CompatibleSkillFormat}）。");

        var fileMap = pkg.Files.ToDictionary(f => f.Path, f => f.Content, StringComparer.Ordinal);
        var chapterIds = new HashSet<string>(StringComparer.Ordinal);
        foreach (var ch in pkg.Chapters)
        {
            if (string.IsNullOrWhiteSpace(ch.Id) || !chapterIds.Add(ch.Id) || !fileMap.ContainsKey(ch.File))
                return (PackageIntegrity.BadAssets, "ASSET_BROKEN", $"教程章节缺失或标识重复：{ch.Id} ({ch.File})");
        }
        foreach (var ch in pkg.Chapters)
        {
            var body = fileMap[ch.File];
            var baseDir = Path.GetDirectoryName(ch.File)?.Replace('\\', '/') ?? "";
            foreach (Match m in ImagePattern.Matches(body))
            {
                var rel = m.Groups[1].Value;
                var full = string.IsNullOrEmpty(baseDir) ? rel : $"{baseDir}/{rel}";
                if (!fileMap.ContainsKey(full))
                    return (PackageIntegrity.BadAssets, "ASSET_BROKEN", $"教程缺图：{full}");
            }
            foreach (Match m in AnchorPattern.Matches(body))
            {
                var anchor = m.Groups[1].Value;
                if (!chapterIds.Contains(anchor))
                    return (PackageIntegrity.BadAssets, "ASSET_BROKEN", $"教程坏链：#{anchor}");
            }
        }

        // Check eight-cell meeting-room grid invariant (rejects any cell mismatch, including strict > mutant).
        if (pkg.MeetingGrid != null)
        {
            var zeroOk = pkg.MeetingGrid.ZeroGapAllowed.Order().SequenceEqual(ExpectedZeroOffsets);
            var tenOk = pkg.MeetingGrid.TenGapAllowed.Order().SequenceEqual(ExpectedTenOffsets);
            if (!zeroOk || !tenOk)
                return (PackageIntegrity.BadGrid, "GRID_MISMATCH",
                    "教程内置会议室八格判定结果被改变，拒绝切换并保留上一可用版本。");
        }
        return (PackageIntegrity.AllOk, null, null);
    }

    public M3UpdateDiff PreviewSkillUpdate(M3SkillPackage candidate)
    {
        lock (sync)
        {
            var (integrity, code, msg) = InspectSkill(candidate);
            var prev = state.ActiveSkill;
            var prevMap = (prev?.Skills ?? []).ToDictionary(s => s.Id, StringComparer.Ordinal);
            var nextMap = candidate.Skills.ToDictionary(s => s.Id, StringComparer.Ordinal);
            var added = nextMap.Keys.Except(prevMap.Keys).Order(StringComparer.Ordinal).ToArray();
            var removed = prevMap.Keys.Except(nextMap.Keys).Order(StringComparer.Ordinal).ToArray();
            var changed = nextMap.Keys.Intersect(prevMap.Keys)
                .Where(k => prevMap[k].Digest != nextMap[k].Digest || prevMap[k].Version != nextMap[k].Version)
                .Order(StringComparer.Ordinal).ToArray();
            var needsPerm = candidate.AddedPermissions.Length > 0 || candidate.AddedEgress.Length > 0;
            return new M3UpdateDiff(PackageKind.Skill, prev?.Version ?? "none", candidate.Version,
                added, removed, changed, candidate.AddedPermissions, candidate.AddedEgress,
                needsPerm, RequiresDesktopRestart: false, integrity, code, msg);
        }
    }

    public M3UpdateDiff PreviewTutorialUpdate(M3TutorialPackage candidate)
    {
        lock (sync)
        {
            var (integrity, code, msg) = InspectTutorial(candidate);
            var prev = state.ActiveTutorial;
            var prevIds = (prev?.Chapters ?? []).Select(c => c.Id).ToHashSet(StringComparer.Ordinal);
            var nextIds = candidate.Chapters.Select(c => c.Id).ToHashSet(StringComparer.Ordinal);
            var prevFiles = (prev?.Files ?? []).ToDictionary(f => f.Path, f => f.Sha256, StringComparer.Ordinal);
            var added = nextIds.Except(prevIds).Order(StringComparer.Ordinal).ToArray();
            var removed = prevIds.Except(nextIds).Order(StringComparer.Ordinal).ToArray();
            var changed = candidate.Chapters
                .Where(c => prevIds.Contains(c.Id) &&
                    (!prevFiles.TryGetValue(c.File, out var oldHash) ||
                     oldHash != candidate.Files.First(f => f.Path == c.File).Sha256))
                .Select(c => c.Id).Order(StringComparer.Ordinal).ToArray();
            var needsPerm = candidate.AddedPermissions.Length > 0 || candidate.AddedEgress.Length > 0;
            return new M3UpdateDiff(PackageKind.Tutorial, prev?.Version ?? "none", candidate.Version,
                added, removed, changed, candidate.AddedPermissions, candidate.AddedEgress,
                needsPerm, RequiresDesktopRestart: false, integrity, code, msg);
        }
    }

    public M3UpdateResult ApplySkillUpdate(M3SkillPackage candidate, bool userAccepted,
        bool confirmPermissionEscalation = false, bool interruptSwitch = false,
        ProtectedAssetDigests? currentAssets = null)
    {
        lock (sync)
        {
            var diff = PreviewSkillUpdate(candidate);
            var prevVersion = state.ActiveSkill?.Version ?? "none";
            var decisionInput = new M3UpdateDecisionInput(
                PackageKind.Skill, diff.Integrity, diff.RequiresPermissionConfirm,
                confirmPermissionEscalation, userAccepted, interruptSwitch);
            var outcome = M3UpdateRules.Evaluate(decisionInput);
            var assetsOk = currentAssets == null || state.BaselineAssets == null || state.BaselineAssets == currentAssets;
            var (errorCode, message) = outcome switch
            {
                M3UpdateOutcome.Activate => (null, $"技能包已独立更新至 {candidate.Version}，旧任务仍锁定原摘要。"),
                M3UpdateOutcome.AwaitPermissionConfirm => ("PERMISSION_CONFIRM_REQUIRED",
                    "候选技能新增权限或外发行为，需单独确认后才会切换；当前保留原版。"),
                M3UpdateOutcome.Rollback => ("SWITCH_INTERRUPTED", "切换过程发生中断，已安全回退至上一可用技能版本。"),
                _ => (diff.ErrorCode ?? "USER_REJECTED", diff.ErrorMessage ?? "已拒绝本次更新，保留原版。")
            };
            if (outcome == M3UpdateOutcome.Activate)
            {
                if (state.ActiveSkill != null &&
                    !state.ArchivedSkills.Any(s => s.ComputeManifestDigest() == state.ActiveSkill.ComputeManifestDigest()))
                    state.ArchivedSkills.Add(state.ActiveSkill);
                state.ActiveSkill = candidate;
                state.SkillRestoredOld = false;
                Save(state);
            }
            var activeAfter = state.ActiveSkill?.Version ?? "none";
            state.History.Add(new(PackageKind.Skill, candidate.Version, prevVersion, activeAfter,
                outcome, errorCode ?? "OK", message, outcome == M3UpdateOutcome.Activate ? 1 : 0, assetsOk, time.GetUtcNow()));
            Save(state);
            return new M3UpdateResult(outcome, activeAfter, prevVersion, errorCode, message, diff,
                assetsOk, RequiresDesktopRestart: false,
                new Dictionary<string, double>(state.ReadingProgress, StringComparer.Ordinal), []);
        }
    }

    public M3UpdateResult ApplyTutorialUpdate(M3TutorialPackage candidate, bool userAccepted,
        bool confirmPermissionEscalation = false, bool interruptSwitch = false,
        ProtectedAssetDigests? currentAssets = null)
    {
        lock (sync)
        {
            var diff = PreviewTutorialUpdate(candidate);
            var prevVersion = state.ActiveTutorial?.Version ?? "none";
            var decisionInput = new M3UpdateDecisionInput(
                PackageKind.Tutorial, diff.Integrity, diff.RequiresPermissionConfirm,
                confirmPermissionEscalation, userAccepted, interruptSwitch);
            var outcome = M3UpdateRules.Evaluate(decisionInput);
            var assetsOk = currentAssets == null || state.BaselineAssets == null || state.BaselineAssets == currentAssets;
            var dropped = Array.Empty<string>();
            var (errorCode, message) = outcome switch
            {
                M3UpdateOutcome.Activate => (null, $"内置教程已热更新至 {candidate.Version}，无需重发桌面版，已按稳定章节标识保留阅读进度。"),
                M3UpdateOutcome.AwaitPermissionConfirm => ("PERMISSION_CONFIRM_REQUIRED",
                    "候选教程新增权限或外发行为，需单独确认后才会切换；当前保留原版。"),
                M3UpdateOutcome.Rollback => ("SWITCH_INTERRUPTED", "教程切换中断，已安全回退至上一可用教程版本。"),
                _ => (diff.ErrorCode ?? "USER_REJECTED", diff.ErrorMessage ?? "已拒绝教程更新，保留原版。")
            };
            if (outcome == M3UpdateOutcome.Activate)
            {
                if (state.ActiveTutorial != null &&
                    !state.ArchivedTutorials.Any(t => t.ComputeManifestDigest() == state.ActiveTutorial.ComputeManifestDigest()))
                    state.ArchivedTutorials.Add(state.ActiveTutorial);
                var validIds = candidate.Chapters.Select(c => c.Id).ToHashSet(StringComparer.Ordinal);
                dropped = state.ReadingProgress.Keys.Where(id => !validIds.Contains(id)).Order(StringComparer.Ordinal).ToArray();
                foreach (var oldId in dropped) state.ReadingProgress.Remove(oldId);
                state.ActiveTutorial = candidate;
                Save(state);
            }
            var activeAfter = state.ActiveTutorial?.Version ?? "none";
            state.History.Add(new(PackageKind.Tutorial, candidate.Version, prevVersion, activeAfter,
                outcome, errorCode ?? "OK", message, outcome == M3UpdateOutcome.Activate ? 1 : 0, assetsOk, time.GetUtcNow()));
            Save(state);
            return new M3UpdateResult(outcome, activeAfter, prevVersion, errorCode, message, diff,
                assetsOk, RequiresDesktopRestart: false,
                new Dictionary<string, double>(state.ReadingProgress, StringComparer.Ordinal), dropped);
        }
    }

    public M3SkillPackage RollbackSkillTo(string version)
    {
        lock (sync)
        {
            var target = state.ArchivedSkills.LastOrDefault(s => s.Version == version) ?? throw new DeskError("NOT_FOUND");
            if (state.ActiveSkill != null &&
                !state.ArchivedSkills.Any(s => s.ComputeManifestDigest() == state.ActiveSkill.ComputeManifestDigest()))
                state.ArchivedSkills.Add(state.ActiveSkill);
            state.ActiveSkill = target;
            state.SkillRestoredOld = true;
            // R-62: state.ToolAuthorizations is intentionally NEVER restored on rollback.
            Save(state);
            return target;
        }
    }

    public M3TutorialPackage RollbackTutorialTo(string version)
    {
        lock (sync)
        {
            var target = state.ArchivedTutorials.LastOrDefault(t => t.Version == version) ?? throw new DeskError("NOT_FOUND");
            if (state.ActiveTutorial != null &&
                !state.ArchivedTutorials.Any(t => t.ComputeManifestDigest() == state.ActiveTutorial.ComputeManifestDigest()))
                state.ArchivedTutorials.Add(state.ActiveTutorial);
            state.ActiveTutorial = target;
            Save(state);
            return target;
        }
    }
}
