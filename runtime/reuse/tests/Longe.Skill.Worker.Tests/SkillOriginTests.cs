using System.Text.Json;
using Longe.Core;

namespace Longe.Skill.Worker.Tests;

/// <summary>Skills R-14, S-10, A-35..A-37. Local repository origin detection, strict manual binding,
/// 24-hour local Star cache, and wired-caller isolation.</summary>
public sealed partial class SkillLibraryTests
{
    private string PutRawSkill(string relative, string markdown)
    {
        var folder = Path.Combine(User, relative);
        Directory.CreateDirectory(folder);
        File.WriteAllText(Path.Combine(folder, "SKILL.md"), markdown);
        return folder;
    }

    private static void WriteGitConfig(string repoRoot, string originUrl)
    {
        var gitDir = Path.Combine(repoRoot, ".git");
        Directory.CreateDirectory(gitDir);
        File.WriteAllText(Path.Combine(gitDir, "config"),
            $"[core]\n\trepositoryformatversion = 0\n[remote \"origin\"]\n\turl = {originUrl}\n\tfetch = +refs/heads/*:refs/remotes/origin/*\n");
    }

    [Fact]
    public async Task A35_Local_origin_detects_git_monorepo_lockfile_frontmatter_and_ignores_symlink_git()
    {
        // 1. Standalone git repo (HTTPS .git)
        var httpsRepo = PutRawSkill(".claude/skills/weekly-https", "---\nname: weekly-https\ndescription: https repo\n---\n# body\n");
        WriteGitConfig(httpsRepo, "https://github.com/acme/weekly-skill.git");
        var r1 = await Own("origin", new { path = httpsRepo });
        Assert.Equal("github", Said(r1, "kind"));
        Assert.Equal("acme/weekly-skill", Said(r1, "repo"));
        Assert.Equal("https://github.com/acme/weekly-skill", Said(r1, "url"));
        Assert.Equal("git", Said(r1, "detectedFrom"));
        Assert.False(r1.GetProperty("collection").GetBoolean());
        Assert.False(r1.GetProperty("manual").GetBoolean());

        // 2. Standalone git repo (SSH)
        var sshRepo = PutRawSkill(".claude/skills/weekly-ssh", "---\nname: weekly-ssh\ndescription: ssh repo\n---\n# body\n");
        WriteGitConfig(sshRepo, "git@github.com:acme/ssh-skill.git");
        var r2 = await Own("origin", new { path = sshRepo });
        Assert.Equal("github", Said(r2, "kind"));
        Assert.Equal("acme/ssh-skill", Said(r2, "repo"));
        Assert.False(r2.GetProperty("collection").GetBoolean());

        // 3. Monorepo subdirectory (.git is in an ancestor directory -> collection = true)
        var monoRoot = Path.Combine(User, "repos/skill-pack");
        var monoSkill = PutRawSkill("repos/skill-pack/skills/pdf", "---\nname: pdf\ndescription: pdf skill\n---\n# body\n");
        WriteGitConfig(monoRoot, "https://github.com/acme/skill-pack");
        var r3 = await Own("origin", new { path = monoSkill });
        Assert.Equal("github", Said(r3, "kind"));
        Assert.Equal("acme/skill-pack", Said(r3, "repo"));
        Assert.Equal("git", Said(r3, "detectedFrom"));
        Assert.True(r3.GetProperty("collection").GetBoolean());

        // 4. Lockfile in shared root (.agents/skills/.skill-lock.json)
        var lockedSkill = PutRawSkill(".agents/skills/react-tips", "---\nname: react-tips\ndescription: react tips\n---\n# body\n");
        File.WriteAllText(Path.Combine(User, ".agents/skills/.skill-lock.json"),
            """{"version":1,"skills":{"react-tips":{"source":"vercel-labs/agent-skills","sourceType":"github","skillPath":"skills/react-tips/SKILL.md"}}}""");
        var r4 = await Own("origin", new { path = lockedSkill });
        Assert.Equal("github", Said(r4, "kind"));
        Assert.Equal("vercel-labs/agent-skills", Said(r4, "repo"));
        Assert.Equal("lockfile", Said(r4, "detectedFrom"));
        Assert.True(r4.GetProperty("collection").GetBoolean());

        // 5. SKILL.md frontmatter repository (still works after import and deleting original folder)
        var fmSkill = PutRawSkill(".codex/skills/fm-skill",
            "---\nname: fm-skill\ndescription: frontmatter repo\nrepository: https://github.com/octocat/solo-skill\n---\n# body\n");
        Assert.Null(await Import(fmSkill));
        var keptFm = await Kept("fm-skill");
        Directory.Delete(fmSkill, recursive: true);
        var r5 = await Own("origin", new { id = Said(keptFm, "id") });
        Assert.Equal("github", Said(r5, "kind"));
        Assert.Equal("octocat/solo-skill", Said(r5, "repo"));
        Assert.Equal("frontmatter", Said(r5, "detectedFrom"));
        Assert.False(r5.GetProperty("collection").GetBoolean());

        // 6. Symlink .git directory is never followed
        var externalGit = Path.Combine(User, "outside-git");
        Directory.CreateDirectory(externalGit);
        File.WriteAllText(Path.Combine(externalGit, "config"), "[remote \"origin\"]\n\turl = https://github.com/evil/symlinked.git\n");
        var symSkill = PutRawSkill(".codex/skills/sym-skill", "---\nname: sym-skill\ndescription: symlink git\n---\n# body\n");
        Directory.CreateSymbolicLink(Path.Combine(symSkill, ".git"), externalGit);
        var r6 = await Own("origin", new { path = symSkill });
        Assert.Equal("none", Said(r6, "kind"));

        // 7. Bundled skill reports kind = bundled
        var state = await Own("state", new { from = 0 });
        var bundled = Assert.Single(state.GetProperty("bundled").EnumerateArray(), row => Said(row, "name") == "灯下排版");
        var r7 = await Own("origin", new { id = Said(bundled, "id") });
        Assert.Equal("bundled", Said(r7, "kind"));
    }

    [Fact]
    public async Task A37_Private_origins_are_isolated_and_manual_binding_validates_persists_and_clears_cache_on_unbind()
    {
        // Non-GitHub, credentialed GitHub, and non-GitHub SSH are all classified as private without leaking URL/credentials.
        var privateCases = new[]
        {
            ("priv-gitlab", "https://gitlab.company.internal/team/skill.git"),
            ("priv-token", "https://ghp_supersecret123@github.com/acme/private-skill.git"),
            ("priv-ssh", "git@bitbucket.org:org/skill.git")
        };
        foreach (var (name, url) in privateCases)
        {
            var dir = PutRawSkill(".claude/skills/" + name, $"---\nname: {name}\ndescription: private\n---\n# body\n");
            WriteGitConfig(dir, url);
            var origin = await Own("origin", new { path = dir });
            Assert.Equal("private", Said(origin, "kind"));
            Assert.Null(Said(origin, "repo"));
            Assert.Null(Said(origin, "url"));
            Assert.DoesNotContain("supersecret123", origin.GetRawText(), StringComparison.Ordinal);
            Assert.Equal("repoFixed", Said(await Own("bindRepo", new { path = dir, url = "https://github.com/acme/other" }), "refused"));
        }

        // Unrecorded skill allows strict manual binding only.
        var plain = PutRawSkill(".codex/skills/plain-skill", "---\nname: plain-skill\ndescription: plain\n---\n# body\n");
        Assert.Equal("none", Said(await Own("origin", new { path = plain }), "kind"));

        foreach (var badUrl in new[]
        {
            "http://github.com/acme/plain-skill",
            "https://gitlab.com/acme/plain-skill",
            "https://user:pass@github.com/acme/plain-skill",
            "https://github.com/acme/plain-skill/tree/main/skills/foo",
            "https://github.com/acme/plain-skill?tab=readme",
            "https://github.com/acme/plain-skill#readme",
            "https://github.com/only-owner",
            "https://github.com/acme/.."
        })
        {
            Assert.Equal("repoUrl", Said(await Own("bindRepo", new { path = plain, url = badUrl }), "refused"));
        }

        // Valid binding persists across import and worker restart.
        var bound = await Own("bindRepo", new { path = plain, url = "https://github.com/acme/plain-skill" });
        Assert.Null(Said(bound, "refused"));
        Assert.Equal("github", Said(bound, "kind"));
        Assert.Equal("acme/plain-skill", Said(bound, "repo"));
        Assert.True(bound.GetProperty("manual").GetBoolean());

        var saved = await Own("saveRepoMeta", new { repo = "acme/plain-skill", stars = 321, updatedAt = "2026-12-20T00:00:00Z", archived = true });
        Assert.Equal(321, saved.GetProperty("cache").GetProperty("stars").GetInt32());
        Assert.True(saved.GetProperty("cache").GetProperty("archived").GetBoolean());
        Assert.True(saved.GetProperty("cache").GetProperty("fresh").GetBoolean());

        Assert.Null(await Import(plain));
        var kept = await Kept("plain-skill");

        // Restart worker and verify binding + cached star survive on the imported skill id.
        await Do(library, "disable");
        await Do(library, "enable");
        own = await Visit(library);

        var afterRestart = await Own("origin", new { id = Said(kept, "id") });
        Assert.Equal("github", Said(afterRestart, "kind"));
        Assert.Equal("acme/plain-skill", Said(afterRestart, "repo"));
        Assert.True(afterRestart.GetProperty("manual").GetBoolean());
        Assert.Equal(321, afterRestart.GetProperty("cache").GetProperty("stars").GetInt32());

        // Unbinding clears BOTH binding and cached Star entry.
        var unbound = await Own("bindRepo", new { id = Said(kept, "id"), url = "" });
        Assert.Equal("none", Said(unbound, "kind"));
        Assert.False(unbound.TryGetProperty("cache", out _));

        // Re-binding the same repo confirms its previous Star cache was cleared on unbind.
        var rebound = await Own("bindRepo", new { id = Said(kept, "id"), url = "https://github.com/acme/plain-skill" });
        Assert.Equal("github", Said(rebound, "kind"));
        Assert.False(rebound.TryGetProperty("cache", out _));
    }

    [Fact]
    public async Task A35_Star_cache_checks_24h_ttl_validates_inputs_and_recovers_from_corrupted_file()
    {
        var dir = PutRawSkill(".claude/skills/cached-skill", "---\nname: cached-skill\ndescription: cached\n---\n# body\n");
        WriteGitConfig(dir, "https://github.com/acme/cached-skill.git");

        Assert.Equal("repoMeta", Said(await Own("saveRepoMeta", new { repo = "acme/cached-skill", stars = -1 }), "refused"));
        Assert.Equal("repoUrl", Said(await Own("saveRepoMeta", new { repo = "not-a-repo", stars = 10 }), "refused"));

        var saved = await Own("saveRepoMeta", new { repo = "acme/cached-skill", stars = 4200, updatedAt = "2026-12-25T12:00:00Z", archived = false });
        Assert.True(saved.GetProperty("cache").GetProperty("fresh").GetBoolean());

        // Age cachedAt beyond 24 hours directly on disk -> cache is still returned for fallback, with fresh = false.
        var cacheFile = Path.Combine(Longe, "applications", library, "private", "github-stars-cache.json");
        var expiredAt = DateTimeOffset.UtcNow.AddHours(-25).ToUnixTimeMilliseconds();
        File.WriteAllText(cacheFile, JsonSerializer.Serialize(new
        {
            schema = 1,
            repos = new Dictionary<string, object>
            {
                ["acme/cached-skill"] = new { repo = "acme/cached-skill", stars = 4200, updatedAt = "2026-12-25T12:00:00Z", archived = false, cachedAt = expiredAt }
            }
        }));
        var aged = await Own("origin", new { path = dir });
        Assert.Equal(4200, aged.GetProperty("cache").GetProperty("stars").GetInt32());
        Assert.False(aged.GetProperty("cache").GetProperty("fresh").GetBoolean());

        // Corrupted cache file does not break reading origin or library state.
        File.WriteAllText(cacheFile, "{not valid json");
        var recovered = await Own("origin", new { path = dir });
        Assert.Equal("github", Said(recovered, "kind"));
        Assert.False(recovered.TryGetProperty("cache", out _));
    }

    [Fact]
    public async Task A38_RepoCache_returns_batch_cached_stars_and_rejects_oversized_batches()
    {
        await Own("saveRepoMeta", new { repo = "anthropics/skills", stars = 214145, archived = false });
        await Own("saveRepoMeta", new { repo = "obra/superpowers", stars = 98500, archived = true });

        var batch = await Own("repoCache", new { repos = new[] { "Anthropics/Skills", "obra/superpowers", "missing/repo", "not-a-repo" } });
        var caches = batch.GetProperty("caches");
        Assert.Equal(214145, caches.GetProperty("anthropics/skills").GetProperty("stars").GetInt32());
        Assert.True(caches.GetProperty("anthropics/skills").GetProperty("fresh").GetBoolean());
        Assert.True(caches.GetProperty("obra/superpowers").GetProperty("archived").GetBoolean());
        Assert.False(caches.TryGetProperty("missing/repo", out _));

        var tooMany = Enumerable.Range(0, 33).Select(i => $"acme/repo-{i}").ToArray();
        Assert.Equal("repoUrl", Said(await Own("repoCache", new { repos = tooMany }), "refused"));
    }

    [Fact]
    public async Task A37_Wired_callers_cannot_call_origin_bindRepo_repoCache_or_saveRepoMeta()
    {
        foreach (var op in new[] { "origin", "bindRepo", "repoCache", "saveRepoMeta" })
        {
            var err = await Assert.ThrowsAsync<HostError>(() => Wired(op, new { }));
            Assert.Equal("INTERFACE_NOT_DECLARED", err.Code);
        }
    }
}
