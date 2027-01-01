using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.Json.Serialization;
using System.Text.RegularExpressions;
using Longe.LocalStorage;
using Longe.Skill.Library;
using YamlDotNet.Core;
using YamlDotNet.RepresentationModel;

namespace Longe.Skill.Worker;

/// <summary>
/// R-14, D-135. Purely local repository origin detection, manual public GitHub repository binding,
/// and 24-hour local GitHub Star metadata cache. The worker never performs any network I/O.
/// </summary>
internal sealed partial class SkillShelf
{
    private const int MaxGitConfigBytes = 64 * 1024;
    private const int MaxLockfileBytes = 256 * 1024;
    private const int MaxCacheEntries = 512;
    private const int MaxBindingsEntries = 512;
    private const int MaxParentWalkDepth = 6;
    private static readonly TimeSpan StarCacheTtl = TimeSpan.FromHours(24);
    private static readonly Regex GitHubOwnerRegex = new("^[A-Za-z0-9](?:[A-Za-z0-9-]{0,37}[A-Za-z0-9])?$", RegexOptions.CultureInvariant);
    private static readonly Regex GitHubRepoRegex = new("^[A-Za-z0-9._-]{1,100}$", RegexOptions.CultureInvariant);
    private static readonly string[] FrontmatterRepoKeys = ["repository", "repo", "source", "homepage", "url"];
    private static readonly string[] LockfileNames = [".skill-lock.json", "skills-lock.json"];
    private static readonly string[] LockfileUrlKeys = ["sourceUrl", "repository", "repo", "url", "source", "homepage"];

    private readonly SemaphoreSlim originGate = new(1, 1);

    private string BindingsPath => Path.Combine(home, "repo-bindings.json");
    private string StarCachePath => Path.Combine(home, "github-stars-cache.json");

    internal sealed record DetectedOrigin(string Kind, string? Repo, string? Url, bool Collection, string? DetectedFrom);

    private sealed record RepoBindingEntry(string Repo, string Url, long BoundAt);
    private sealed record RepoBindingsDoc(int Schema, Dictionary<string, RepoBindingEntry> Bindings);

    private sealed record RepoStarCacheEntry(string Repo, int Stars, string? UpdatedAt, bool Archived, long CachedAt);
    private sealed record RepoStarCacheDoc(int Schema, Dictionary<string, RepoStarCacheEntry> Repos);

    // ---- Worker operations (own page only; wired callers cannot reach these) ----

    private async Task<object> OriginAsync(string? id, string? path, CancellationToken stop)
    {
        var target = await ResolveOriginTargetAsync(id, path, stop);
        if (target.Bundled) return new { skillId = target.SkillId, kind = "bundled" };
        await originGate.WaitAsync(stop);
        try
        {
            return BuildOriginView(target);
        }
        finally { originGate.Release(); }
    }

    private async Task<object> BindRepoAsync(string? id, string? path, string? rawUrl, CancellationToken stop)
    {
        var target = await ResolveOriginTargetAsync(id, path, stop);
        if (target.Bundled) throw new Refusal("bundled");
        await originGate.WaitAsync(stop);
        try
        {
            var bindings = ReadBindings();
            var trimmed = rawUrl?.Trim() ?? "";
            if (trimmed.Length == 0)
            {
                if (bindings.Bindings.Remove(target.SkillId, out var removed))
                {
                    await WriteBindingsAsync(bindings, stop);
                    var cache = ReadStarCache();
                    if (cache.Repos.Remove(removed.Repo.ToLowerInvariant()))
                        await WriteStarCacheAsync(cache, stop);
                }
                return BuildOriginView(target);
            }

            if (!TryParseManualGitHubUrl(trimmed, out var repo, out var canonicalUrl))
                throw new Refusal("repoUrl");

            // Only allow binding for skills without an auto-detected public or private origin, or updating an existing manual binding.
            var detected = DetectLocalOrigin(target.FolderPath, target.Markdown);
            if (!bindings.Bindings.ContainsKey(target.SkillId) && detected.Kind != "none")
                throw new Refusal("repoFixed");

            var now = clock.GetUtcNow().ToUnixTimeMilliseconds();
            bindings.Bindings[target.SkillId] = new RepoBindingEntry(repo, canonicalUrl, now);
            TrimOldest(bindings.Bindings, MaxBindingsEntries, entry => entry.BoundAt);
            await WriteBindingsAsync(bindings, stop);
            return BuildOriginView(target);
        }
        finally { originGate.Release(); }
    }

    private async Task<object> RepoCacheAsync(IReadOnlyList<string> rawRepos, CancellationToken stop)
    {
        if (rawRepos.Count > 32) throw new Refusal("repoUrl");
        await originGate.WaitAsync(stop);
        try
        {
            var cache = ReadStarCache();
            var now = clock.GetUtcNow().ToUnixTimeMilliseconds();
            var found = new Dictionary<string, object>(StringComparer.Ordinal);
            foreach (var raw in rawRepos)
            {
                if (!TryNormalizeOwnerRepo(raw, out var normalized)) continue;
                var key = normalized.ToLowerInvariant();
                if (!found.ContainsKey(key) && cache.Repos.TryGetValue(key, out var entry))
                {
                    found[key] = FormatCache(entry, now);
                }
            }
            return new { caches = found };
        }
        finally { originGate.Release(); }
    }

    private async Task<object> SaveRepoMetaAsync(string repo, int stars, string? updatedAt, bool archived, CancellationToken stop)
    {
        if (!TryNormalizeOwnerRepo(repo, out var normalizedRepo)) throw new Refusal("repoUrl");
        if (stars < 0) throw new Refusal("repoMeta");
        string? cleanUpdatedAt = null;
        if (!string.IsNullOrWhiteSpace(updatedAt))
        {
            cleanUpdatedAt = updatedAt.Trim();
            if (cleanUpdatedAt.Length > 64 || cleanUpdatedAt.Any(c => c < 0x20 || c == 0x7f))
                throw new Refusal("repoMeta");
        }

        await originGate.WaitAsync(stop);
        try
        {
            var cache = ReadStarCache();
            var now = clock.GetUtcNow().ToUnixTimeMilliseconds();
            var entry = new RepoStarCacheEntry(normalizedRepo, stars, cleanUpdatedAt, archived, now);
            cache.Repos[normalizedRepo.ToLowerInvariant()] = entry;
            TrimOldest(cache.Repos, MaxCacheEntries, item => item.CachedAt);
            await WriteStarCacheAsync(cache, stop);
            return new { cache = FormatCache(entry, now) };
        }
        finally { originGate.Release(); }
    }

    // ---- Target resolution & view building ----

    private sealed record OriginTarget(string SkillId, bool Bundled, string? FolderPath, string? Markdown);

    private static readonly JsonSerializerOptions SourceIdentityJson = new(JsonSerializerDefaults.Web)
    {
        Converters = { new JsonStringEnumConverter() },
    };

    private static string LocalSkillIdentity(string canonicalSource)
    {
        var location = Path.TrimEndingDirectorySeparator(Path.GetFullPath(canonicalSource));
        if (OperatingSystem.IsWindows()) location = location.ToUpperInvariant();
        var key = new SkillSource(SkillSourceKind.Local, location);
        return Convert.ToHexStringLower(SHA256.HashData(JsonSerializer.SerializeToUtf8Bytes(key, SourceIdentityJson)));
    }

    private async Task<OriginTarget> ResolveOriginTargetAsync(string? id, string? path, CancellationToken stop)
    {
        if (!string.IsNullOrWhiteSpace(id))
        {
            if (BundledLibrarySkills.FindById(id) != null)
                return new OriginTarget(id, Bundled: true, FolderPath: null, Markdown: null);
            var state = await KeptAsync(stop);
            var entry = state.Entries.FirstOrDefault(e => e.Identity == id) ?? throw new Refusal("stale");
            var reading = await StoredAsync(entry, entry.Current, stop);
            string? folderPath = entry.Source.Kind == SkillSourceKind.Local ? Canonical(entry.Source.Location) : null;
            return new OriginTarget(entry.Identity, Bundled: false, FolderPath: folderPath, Markdown: reading?.Text);
        }
        if (!string.IsNullOrWhiteSpace(path))
        {
            var source = Canonical(Folder(path)) ?? throw new Refusal("gone");
            var skillId = LocalSkillIdentity(source);
            string? markdown = null;
            lock (looked)
            {
                // Prefer recently looked reading if present; otherwise read SKILL.md directly with symlink/size checks.
            }
            var docPath = Path.Combine(source, Reading.Document);
            if (OwnerOnlyPath.ValidateFileIfExists(docPath, tightenPermissions: false))
            {
                try
                {
                    var file = await LocalContentSnapshot.CaptureFileAsync(docPath, Reading.Document, stop);
                    if (file.ReadBytes(Reading.Document).Length <= 128 * 1024)
                        markdown = file.ReadText(Reading.Document);
                }
                catch (Exception e) when (e is IOException or UnauthorizedAccessException or InvalidDataException or ArgumentException) { }
            }
            return new OriginTarget(skillId, Bundled: false, FolderPath: source, Markdown: markdown);
        }
        throw new Refusal("gone");
    }

    private object BuildOriginView(OriginTarget target)
    {
        var bindings = ReadBindings();
        var cache = ReadStarCache();
        var now = clock.GetUtcNow().ToUnixTimeMilliseconds();

        if (bindings.Bindings.TryGetValue(target.SkillId, out var bound))
        {
            cache.Repos.TryGetValue(bound.Repo.ToLowerInvariant(), out var cached);
            return new
            {
                skillId = target.SkillId,
                kind = "github",
                repo = bound.Repo,
                url = bound.Url,
                collection = false,
                detectedFrom = "manual",
                manual = true,
                cache = cached == null ? null : FormatCache(cached, now)
            };
        }

        var detected = DetectLocalOrigin(target.FolderPath, target.Markdown);
        if (detected.Kind == "github" && detected.Repo != null)
        {
            cache.Repos.TryGetValue(detected.Repo.ToLowerInvariant(), out var cached);
            return new
            {
                skillId = target.SkillId,
                kind = "github",
                repo = detected.Repo,
                url = detected.Url,
                collection = detected.Collection,
                detectedFrom = detected.DetectedFrom,
                manual = false,
                cache = cached == null ? null : FormatCache(cached, now)
            };
        }

        return new
        {
            skillId = target.SkillId,
            kind = detected.Kind,
            detectedFrom = detected.DetectedFrom,
            manual = false
        };
    }

    private static object FormatCache(RepoStarCacheEntry entry, long nowMs)
    {
        var ageMs = Math.Max(0, nowMs - entry.CachedAt);
        var fresh = ageMs < (long)StarCacheTtl.TotalMilliseconds;
        return new
        {
            repo = entry.Repo,
            stars = entry.Stars,
            updatedAt = entry.UpdatedAt,
            archived = entry.Archived,
            cachedAt = entry.CachedAt,
            fresh
        };
    }

    // ---- Pure local detection (R-14 #1 & #2) ----

    private DetectedOrigin DetectLocalOrigin(string? folderPath, string? markdown)
    {
        if (!string.IsNullOrWhiteSpace(folderPath))
        {
            var fromGit = DetectFromGitConfig(folderPath);
            if (fromGit != null) return fromGit;

            var fromLock = DetectFromLockfiles(folderPath);
            if (fromLock != null) return fromLock;
        }

        if (!string.IsNullOrWhiteSpace(markdown))
        {
            var fromFrontmatter = DetectFromFrontmatter(markdown);
            if (fromFrontmatter != null) return fromFrontmatter;
        }

        return new DetectedOrigin("none", null, null, false, null);
    }

    private DetectedOrigin? DetectFromGitConfig(string folderPath)
    {
        var current = folderPath;
        for (var depth = 0; depth <= MaxParentWalkDepth && !string.IsNullOrEmpty(current); depth++)
        {
            if (IsBoundaryDirectory(current)) break;
            try
            {
                var dirInfo = new DirectoryInfo(current);
                if (!dirInfo.Exists || dirInfo.LinkTarget != null) break;

                var gitDir = Path.Combine(current, ".git");
                var gitDirInfo = new DirectoryInfo(gitDir);
                if (gitDirInfo.Exists && gitDirInfo.LinkTarget == null)
                {
                    var configPath = Path.Combine(gitDir, "config");
                    var configText = ReadBoundedRegularFile(configPath, MaxGitConfigBytes);
                    if (configText != null && TryExtractOriginRemoteUrl(configText, out var remoteUrl))
                    {
                        var collection = depth > 0;
                        return ClassifyDetectedUrl(remoteUrl, "git", collection);
                    }
                    // Found a .git directory without an origin remote; do not keep walking above this repo.
                    return null;
                }
            }
            catch (Exception e) when (e is IOException or UnauthorizedAccessException or ArgumentException)
            {
                break;
            }
            var parent = Path.GetDirectoryName(current);
            if (string.IsNullOrEmpty(parent) || string.Equals(parent, current, StringComparison.Ordinal)) break;
            current = parent;
        }
        return null;
    }

    private DetectedOrigin? DetectFromLockfiles(string folderPath)
    {
        var folderName = Path.GetFileName(folderPath);
        if (string.IsNullOrEmpty(folderName)) return null;

        var candidates = new List<(string Dir, bool Shared)>();
        candidates.Add((folderPath, false));
        var parent = Path.GetDirectoryName(folderPath);
        if (!string.IsNullOrEmpty(parent) && !IsBoundaryDirectory(parent))
        {
            candidates.Add((parent, true));
            var grandParent = Path.GetDirectoryName(parent);
            if (!string.IsNullOrEmpty(grandParent) && !IsBoundaryDirectory(grandParent))
                candidates.Add((grandParent, true));
        }

        foreach (var (dir, shared) in candidates)
        {
            try
            {
                var dirInfo = new DirectoryInfo(dir);
                if (!dirInfo.Exists || dirInfo.LinkTarget != null) continue;
                foreach (var fileName in LockfileNames)
                {
                    var lockPath = Path.Combine(dir, fileName);
                    var text = ReadBoundedRegularFile(lockPath, MaxLockfileBytes);
                    if (text == null) continue;
                    var detected = ParseLockfile(text, folderName, shared);
                    if (detected != null) return detected;
                }
            }
            catch (Exception e) when (e is IOException or UnauthorizedAccessException or ArgumentException) { }
        }
        return null;
    }

    private static DetectedOrigin? ParseLockfile(string jsonText, string folderName, bool shared)
    {
        try
        {
            using var doc = JsonDocument.Parse(jsonText);
            if (doc.RootElement.ValueKind != JsonValueKind.Object) return null;

            JsonElement map = doc.RootElement;
            if (doc.RootElement.TryGetProperty("skills", out var skillsNode) && skillsNode.ValueKind == JsonValueKind.Object)
                map = skillsNode;

            JsonElement? matched = null;
            foreach (var prop in map.EnumerateObject())
            {
                if (prop.Name.Equals(folderName, StringComparison.OrdinalIgnoreCase) && prop.Value.ValueKind == JsonValueKind.Object)
                {
                    matched = prop.Value;
                    break;
                }
            }
            if (matched == null && !shared) matched = doc.RootElement;
            if (matched == null || matched.Value.ValueKind != JsonValueKind.Object) return null;

            var entry = matched.Value;
            var collectionHint = false;
            if (entry.TryGetProperty("skillPath", out var sp) && sp.ValueKind == JsonValueKind.String)
            {
                var spVal = sp.GetString()?.Trim().TrimStart('/');
                if (!string.IsNullOrEmpty(spVal) && spVal.Contains('/')) collectionHint = true;
            }
            var sourceType = entry.TryGetProperty("sourceType", out var st) && st.ValueKind == JsonValueKind.String
                ? st.GetString()?.Trim()
                : null;

            foreach (var key in LockfileUrlKeys)
            {
                if (!entry.TryGetProperty(key, out var val) || val.ValueKind != JsonValueKind.String) continue;
                var raw = val.GetString()?.Trim();
                if (string.IsNullOrEmpty(raw)) continue;
                var allowSlug = key is "source" or "repo" && (sourceType == null || sourceType.Equals("github", StringComparison.OrdinalIgnoreCase));
                var classified = ClassifyDetectedUrl(raw, "lockfile", collectionHint, allowGitHubSlug: allowSlug);
                if (classified != null) return classified;
            }
        }
        catch (JsonException) { }
        return null;
    }

    private static DetectedOrigin? DetectFromFrontmatter(string markdown)
    {
        var normalized = markdown.Replace("\r\n", "\n", StringComparison.Ordinal).TrimStart('\uFEFF');
        if (!normalized.StartsWith("---\n", StringComparison.Ordinal)) return null;
        var end = normalized.IndexOf("\n---", 4, StringComparison.Ordinal);
        if (end < 0) return null;

        try
        {
            var yaml = new YamlStream();
            yaml.Load(new StringReader(normalized[4..end]));
            if (yaml.Documents.Count != 1 || yaml.Documents[0].RootNode is not YamlMappingNode mapping) return null;

            var scalars = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
            var nestedScalars = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
            foreach (var (key, value) in mapping.Children)
            {
                if (key is not YamlScalarNode { Value: { } name }) continue;
                if (value is YamlScalarNode { Value: { } text })
                    scalars.TryAdd(name, text);
                else if (value is YamlMappingNode nested && name.Equals("metadata", StringComparison.OrdinalIgnoreCase))
                {
                    foreach (var (nKey, nVal) in nested.Children)
                        if (nKey is YamlScalarNode { Value: { } nName } && nVal is YamlScalarNode { Value: { } nText })
                            nestedScalars.TryAdd(nName, nText);
                }
            }

            foreach (var key in FrontmatterRepoKeys)
            {
                if (scalars.TryGetValue(key, out var raw) && ClassifyDetectedUrl(raw, "frontmatter", false) is { } found)
                    return found;
            }
            foreach (var key in FrontmatterRepoKeys)
            {
                if (nestedScalars.TryGetValue(key, out var raw) && ClassifyDetectedUrl(raw, "frontmatter", false) is { } found)
                    return found;
            }
        }
        catch (Exception e) when (e is YamlException or InvalidOperationException) { }
        return null;
    }

    private bool IsBoundaryDirectory(string dir)
    {
        if (string.IsNullOrEmpty(dir)) return true;
        var trimmed = dir.TrimEnd(Path.DirectorySeparatorChar, Path.AltDirectorySeparatorChar);
        if (trimmed.Length == 0) return true; // filesystem root
        foreach (var h in homes)
        {
            if (string.Equals(trimmed, h.TrimEnd(Path.DirectorySeparatorChar, Path.AltDirectorySeparatorChar), StringComparison.Ordinal))
                return true;
        }
        return false;
    }

    private static string? ReadBoundedRegularFile(string path, int maxBytes)
    {
        try
        {
            var info = new FileInfo(path);
            if (!info.Exists || info.LinkTarget != null || info.Length <= 0 || info.Length > maxBytes) return null;
            using var stream = new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.Read);
            var buffer = new byte[Math.Min((int)info.Length, maxBytes) + 1];
            var total = 0;
            while (total < buffer.Length)
            {
                var n = stream.Read(buffer, total, buffer.Length - total);
                if (n == 0) break;
                total += n;
            }
            if (total > maxBytes) return null;
            return Encoding.UTF8.GetString(buffer, 0, total);
        }
        catch (Exception e) when (e is IOException or UnauthorizedAccessException or ArgumentException)
        {
            return null;
        }
    }

    internal static bool TryExtractOriginRemoteUrl(string gitConfig, out string url)
    {
        url = "";
        var inOrigin = false;
        foreach (var rawLine in gitConfig.Split('\n'))
        {
            var line = rawLine.Trim();
            if (line.Length == 0 || line[0] is '#' or ';') continue;
            if (line[0] == '[' && line[^1] == ']')
            {
                var header = line[1..^1].Trim();
                inOrigin = header.StartsWith("remote", StringComparison.OrdinalIgnoreCase) &&
                    header.Contains("\"origin\"", StringComparison.Ordinal);
                continue;
            }
            if (!inOrigin) continue;
            var eq = line.IndexOf('=');
            if (eq <= 0) continue;
            var key = line[..eq].Trim();
            if (!key.Equals("url", StringComparison.OrdinalIgnoreCase)) continue;
            var value = line[(eq + 1)..].Trim();
            if (value.Length > 0)
            {
                url = value;
                return true;
            }
        }
        return false;
    }

    // ---- URL classification & strict validation ----

    internal static DetectedOrigin? ClassifyDetectedUrl(string raw, string detectedFrom, bool collectionHint, bool allowGitHubSlug = false)
    {
        var value = raw.Trim().Trim('"', '\'');
        if (value.Length is 0 or > 512) return null;

        // 1. Standard GitHub SSH SCP syntax: git@github.com:owner/repo(.git)
        if (value.StartsWith("git@github.com:", StringComparison.OrdinalIgnoreCase))
        {
            var rest = value["git@github.com:".Length..].Trim('/');
            return ParseGitHubPathSegments(rest, detectedFrom, collectionHint);
        }

        // 2. ssh://git@github.com/owner/repo(.git)
        if (value.StartsWith("ssh://", StringComparison.OrdinalIgnoreCase))
        {
            if (Uri.TryCreate(value, UriKind.Absolute, out var sshUri) &&
                sshUri.Host.Equals("github.com", StringComparison.OrdinalIgnoreCase) &&
                (string.IsNullOrEmpty(sshUri.UserInfo) || sshUri.UserInfo.Equals("git", StringComparison.OrdinalIgnoreCase)) &&
                (sshUri.IsDefaultPort || sshUri.Port == 22))
            {
                return ParseGitHubPathSegments(sshUri.AbsolutePath.Trim('/'), detectedFrom, collectionHint);
            }
            return new DetectedOrigin("private", null, null, false, detectedFrom);
        }

        // 3. HTTP / HTTPS URLs
        if (value.StartsWith("https://", StringComparison.OrdinalIgnoreCase) ||
            value.StartsWith("http://", StringComparison.OrdinalIgnoreCase))
        {
            if (!Uri.TryCreate(value, UriKind.Absolute, out var uri))
                return new DetectedOrigin("private", null, null, false, detectedFrom);

            // Any embedded credentials -> private (never leak credentials or query public API).
            if (!string.IsNullOrEmpty(uri.UserInfo))
                return new DetectedOrigin("private", null, null, false, detectedFrom);

            if ((uri.Host.Equals("github.com", StringComparison.OrdinalIgnoreCase) ||
                 uri.Host.Equals("www.github.com", StringComparison.OrdinalIgnoreCase)) &&
                uri.IsDefaultPort)
            {
                var parsed = ParseGitHubPathSegments(uri.AbsolutePath.Trim('/'), detectedFrom, collectionHint);
                return parsed ?? new DetectedOrigin("private", null, null, false, detectedFrom);
            }

            return new DetectedOrigin("private", null, null, false, detectedFrom);
        }

        // 4. Other URI schemes (git://, file://, etc.) or non-GitHub SCP SSH (git@gitlab.internal:org/repo)
        if (value.Contains("://", StringComparison.Ordinal) ||
            value.StartsWith('/') || value.StartsWith("./", StringComparison.Ordinal) || value.StartsWith("../", StringComparison.Ordinal) ||
            (value.Contains('@') && value.Contains(':')))
        {
            return new DetectedOrigin("private", null, null, false, detectedFrom);
        }

        // 5. Lockfile shorthand owner/repo (only when explicitly from a lockfile)
        if (allowGitHubSlug && TryNormalizeOwnerRepo(value, out var slugRepo))
        {
            return new DetectedOrigin("github", slugRepo, "https://github.com/" + slugRepo, collectionHint, detectedFrom);
        }

        return null;
    }

    private static DetectedOrigin? ParseGitHubPathSegments(string trimmedPath, string detectedFrom, bool collectionHint)
    {
        if (string.IsNullOrEmpty(trimmedPath)) return null;
        var parts = trimmedPath.Split('/', StringSplitOptions.RemoveEmptyEntries);
        if (parts.Length < 2) return null;
        var owner = parts[0];
        var repoPart = StripGitSuffix(parts[1]);
        if (!IsValidGitHubOwner(owner) || !IsValidGitHubRepo(repoPart)) return null;
        var collection = collectionHint || parts.Length > 2;
        var repo = owner + "/" + repoPart;
        return new DetectedOrigin("github", repo, "https://github.com/" + repo, collection, detectedFrom);
    }

    /// <summary>R-14 #3. Strict manual binding URL validator: ONLY https://github.com/&lt;owner&gt;/&lt;repo&gt;.</summary>
    internal static bool TryParseManualGitHubUrl(string raw, out string repo, out string canonicalUrl)
    {
        repo = "";
        canonicalUrl = "";
        var value = raw.Trim();
        if (value.Length is 0 or > 256) return false;
        if (value.Any(c => char.IsWhiteSpace(c) || c < 0x21 || c > 0x7e)) return false;
        if (value.IndexOfAny(['@', '?', '#', '\\', '%']) >= 0) return false;
        if (!value.StartsWith("https://github.com/", StringComparison.OrdinalIgnoreCase)) return false;
        if (!Uri.TryCreate(value, UriKind.Absolute, out var uri)) return false;
        if (!uri.Scheme.Equals("https", StringComparison.OrdinalIgnoreCase) ||
            !uri.Host.Equals("github.com", StringComparison.OrdinalIgnoreCase) ||
            !uri.IsDefaultPort ||
            !string.IsNullOrEmpty(uri.UserInfo) ||
            !string.IsNullOrEmpty(uri.Query) ||
            !string.IsNullOrEmpty(uri.Fragment))
            return false;

        var rawPath = value["https://github.com/".Length..];
        if (rawPath.EndsWith('/')) rawPath = rawPath[..^1];
        if (rawPath.Length == 0 || rawPath.Contains("//", StringComparison.Ordinal)) return false;
        var parts = rawPath.Split('/');
        if (parts.Length != 2) return false;

        var owner = parts[0];
        var repoPart = StripGitSuffix(parts[1]);
        if (!IsValidGitHubOwner(owner) || !IsValidGitHubRepo(repoPart)) return false;

        repo = owner + "/" + repoPart;
        canonicalUrl = "https://github.com/" + repo;
        return true;
    }

    internal static bool TryNormalizeOwnerRepo(string raw, out string normalized)
    {
        normalized = "";
        if (string.IsNullOrWhiteSpace(raw)) return false;
        var parts = raw.Trim().Split('/');
        if (parts.Length != 2) return false;
        var owner = parts[0];
        var repo = StripGitSuffix(parts[1]);
        if (!IsValidGitHubOwner(owner) || !IsValidGitHubRepo(repo)) return false;
        normalized = owner + "/" + repo;
        return true;
    }

    private static string StripGitSuffix(string repo) =>
        repo.EndsWith(".git", StringComparison.OrdinalIgnoreCase) && repo.Length > 4 ? repo[..^4] : repo;

    private static bool IsValidGitHubOwner(string s) => GitHubOwnerRegex.IsMatch(s);
    private static bool IsValidGitHubRepo(string s) => s is not ("." or "..") && GitHubRepoRegex.IsMatch(s);

    // ---- Atomic local persistence inside worker private home ----

    private static readonly JsonSerializerOptions OriginJson = new(JsonSerializerDefaults.Web)
    {
        DefaultIgnoreCondition = JsonIgnoreCondition.WhenWritingNull,
    };

    private RepoBindingsDoc ReadBindings()
    {
        try
        {
            if (!OwnerOnlyPath.ValidateFileIfExists(BindingsPath, tightenPermissions: false))
                return new RepoBindingsDoc(1, new Dictionary<string, RepoBindingEntry>(StringComparer.Ordinal));
            var text = ReadBoundedRegularFile(BindingsPath, 512 * 1024);
            if (text == null) return new RepoBindingsDoc(1, new Dictionary<string, RepoBindingEntry>(StringComparer.Ordinal));
            var doc = JsonSerializer.Deserialize<RepoBindingsDoc>(text, OriginJson);
            if (doc == null || doc.Schema != 1 || doc.Bindings == null)
                return new RepoBindingsDoc(1, new Dictionary<string, RepoBindingEntry>(StringComparer.Ordinal));
            var clean = new Dictionary<string, RepoBindingEntry>(StringComparer.Ordinal);
            foreach (var (k, v) in doc.Bindings)
            {
                if (!string.IsNullOrWhiteSpace(k) && v != null && TryNormalizeOwnerRepo(v.Repo, out var nr))
                    clean[k] = new RepoBindingEntry(nr, "https://github.com/" + nr, v.BoundAt);
            }
            return new RepoBindingsDoc(1, clean);
        }
        catch (Exception e) when (e is JsonException or IOException or UnauthorizedAccessException or InvalidDataException)
        {
            return new RepoBindingsDoc(1, new Dictionary<string, RepoBindingEntry>(StringComparer.Ordinal));
        }
    }

    private async Task WriteBindingsAsync(RepoBindingsDoc doc, CancellationToken stop)
    {
        OwnerOnlyPath.EnsureDirectory(home);
        var bytes = JsonSerializer.SerializeToUtf8Bytes(doc, OriginJson);
        await AtomicFile.WriteAsync(BindingsPath, (stream, ct) => stream.WriteAsync(bytes, ct),
            AtomicFilePermissions.OwnerOnly, AtomicFileTargetExpectation.Any, stop);
        OwnerOnlyPath.SyncDirectory(home);
    }

    private RepoStarCacheDoc ReadStarCache()
    {
        try
        {
            if (!OwnerOnlyPath.ValidateFileIfExists(StarCachePath, tightenPermissions: false))
                return new RepoStarCacheDoc(1, new Dictionary<string, RepoStarCacheEntry>(StringComparer.Ordinal));
            var text = ReadBoundedRegularFile(StarCachePath, 512 * 1024);
            if (text == null) return new RepoStarCacheDoc(1, new Dictionary<string, RepoStarCacheEntry>(StringComparer.Ordinal));
            var doc = JsonSerializer.Deserialize<RepoStarCacheDoc>(text, OriginJson);
            if (doc == null || doc.Schema != 1 || doc.Repos == null)
                return new RepoStarCacheDoc(1, new Dictionary<string, RepoStarCacheEntry>(StringComparer.Ordinal));
            var clean = new Dictionary<string, RepoStarCacheEntry>(StringComparer.Ordinal);
            foreach (var (_, v) in doc.Repos)
            {
                if (v != null && v.Stars >= 0 && TryNormalizeOwnerRepo(v.Repo, out var nr))
                    clean[nr.ToLowerInvariant()] = v with { Repo = nr };
            }
            return new RepoStarCacheDoc(1, clean);
        }
        catch (Exception e) when (e is JsonException or IOException or UnauthorizedAccessException or InvalidDataException)
        {
            return new RepoStarCacheDoc(1, new Dictionary<string, RepoStarCacheEntry>(StringComparer.Ordinal));
        }
    }

    private async Task WriteStarCacheAsync(RepoStarCacheDoc doc, CancellationToken stop)
    {
        OwnerOnlyPath.EnsureDirectory(home);
        var bytes = JsonSerializer.SerializeToUtf8Bytes(doc, OriginJson);
        await AtomicFile.WriteAsync(StarCachePath, (stream, ct) => stream.WriteAsync(bytes, ct),
            AtomicFilePermissions.OwnerOnly, AtomicFileTargetExpectation.Any, stop);
        OwnerOnlyPath.SyncDirectory(home);
    }

    private static void TrimOldest<T>(Dictionary<string, T> map, int maxEntries, Func<T, long> timestamp)
    {
        if (map.Count <= maxEntries) return;
        foreach (var key in map.OrderBy(kv => timestamp(kv.Value)).Take(map.Count - maxEntries).Select(kv => kv.Key).ToArray())
            map.Remove(key);
    }
}
