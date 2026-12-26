using System.Net;
using System.Net.Http.Headers;
using System.Text;
using System.Text.Json;
using Longe.Agent.Core.Team;

namespace Longe.Agent.Team;

// M13 Team R-1, R-3, R-5, R-8, R-9, R-11, R-12.
// Strictly outbound-only member client: member initiates HTTP calls to the team host,
// opens ZERO listening ports, registers ZERO callbacks, and stores member tokens exclusively
// in IDeviceSecret via TeamMemberCredentialStore.

internal sealed record TeamConnectionMetadata(
    string TeamHostUrl,
    string TeamHostId,
    string TeamName,
    string MemberId,
    string DisplayName,
    string Role,
    long AuthGen);

internal sealed class TeamMemberClient : IDisposable
{
    private static readonly JsonSerializerOptions JsonOptions = new()
    {
        PropertyNamingPolicy = JsonNamingPolicy.CamelCase,
        PropertyNameCaseInsensitive = false,
        AllowDuplicateProperties = false,
        UnmappedMemberHandling = System.Text.Json.Serialization.JsonUnmappedMemberHandling.Disallow
    };

    private readonly HttpClient http;
    private readonly bool ownsHttp;
    private readonly TeamMemberCredentialStore credentials;
    private readonly Uri baseUri;
    private readonly Func<bool> canDraft;
    private string Origin=>baseUri.GetLeftPart(UriPartial.Authority);

    internal TeamMemberClient(
        string teamHostUrl,
        TeamMemberCredentialStore credentials,
        HttpClient? httpClient = null, Func<bool>? canDraft = null)
    {
        if (!Uri.TryCreate(teamHostUrl?.TrimEnd('/'), UriKind.Absolute, out var uri) ||
            !string.IsNullOrEmpty(uri.UserInfo) || uri.AbsolutePath!="/" || uri.Query!="" || uri.Fragment!="" ||
            (uri.Scheme != Uri.UriSchemeHttps && (uri.Scheme!=Uri.UriSchemeHttp ||
                !IPAddress.TryParse(uri.IdnHost,out var loopback) || !IPAddress.IsLoopback(loopback))))
        {
            throw new ArgumentException("Team host requires an HTTPS origin or an explicit loopback HTTP endpoint.", nameof(teamHostUrl));
        }
        baseUri = uri;
        this.canDraft=canDraft ?? (()=>false);
        this.credentials = credentials ?? throw new ArgumentNullException(nameof(credentials));
        if (httpClient is not null)
        {
            http = httpClient;
            ownsHttp = false;
        }
        else
        {
            http = new HttpClient(new SocketsHttpHandler { AllowAutoRedirect=false, UseCookies=false, UseProxy=false })
            {
                Timeout = TimeSpan.FromSeconds(30),
                MaxResponseContentBufferSize=16*1024*1024
            };
            ownsHttp = true;
        }
    }

    internal Uri BaseUri => baseUri;

    /// <summary>R-7, R-8. Redeems a one-time invite code and persists the 32-byte member token
    /// strictly inside IDeviceSecret; the returned metadata NEVER exposes the raw token.</summary>
    internal async Task<TeamConnectionMetadata> RedeemInviteAsync(
        string inviteCode,
        string displayName,
        CancellationToken cancellationToken = default)
    {
        var req = new TeamInviteRedeemRequest(inviteCode, displayName);
        var resp = await SendAsync<TeamInviteRedeemResponse>(
            HttpMethod.Post, "/team/api/invites/redeem", body: req, token: null, cancellationToken);
        credentials.SaveToken(Origin,resp.TeamHostId, resp.MemberId, resp.MemberToken);
        return new TeamConnectionMetadata(
            Origin,
            resp.TeamHostId,
            resp.TeamName,
            resp.MemberId,
            resp.DisplayName,
            resp.Role,
            resp.AuthGen);
    }

    internal Task<TeamFeedResponse> GetFeedAsync(TeamConnectionMetadata meta, CancellationToken cancellationToken = default) =>
        SendAuthedAsync<TeamFeedResponse>(HttpMethod.Get, "/team/api/feed", meta, body: null, cancellationToken);

    internal Task<TeamSharedObjectView> GetObjectAsync(
        TeamConnectionMetadata meta,
        string kind,
        string id,
        CancellationToken cancellationToken = default) =>
        SendAuthedAsync<TeamSharedObjectView>(
            HttpMethod.Get,
            $"/team/api/objects/{Uri.EscapeDataString(kind)}/{Uri.EscapeDataString(id)}",
            meta,
            body: null,
            cancellationToken);

    /// <summary>R-1, R-3. Materializes local snippets through the privacy allowlist and sends ONLY
    /// human-confirmed explicit submissions to the team host.</summary>
    internal Task<TeamSlotView> SubmitAsync(
        TeamConnectionMetadata meta,
        string bodyText,
        IReadOnlyList<LocalSnippetSource>? localSnippets,
        bool humanConfirmed,
        bool isPublicMention = false,
        bool hasLocalModel = true,
        CancellationToken cancellationToken = default)
    {
        // The optional flag can narrow the trusted decision, never assert a model exists.
        hasLocalModel=hasLocalModel && canDraft();
        if (!hasLocalModel && (!isPublicMention || localSnippets is {Count:>0}) ||
            isPublicMention && !TeamHostPolicy.IsPublicQuestion(bodyText))
            throw new TeamProtocolException("PUBLIC_MENTION_REQUIRED",403,TeamHostPolicy.PrivateDisabledNotice);
        var action = isPublicMention ? TeamLocalAction.PublicMentionSubmit : TeamLocalAction.ExplicitSubmit;
        var decision = TeamHostPolicy.CheckAction(action, ParseRole(meta.Role), hasLocalModel, humanConfirmed);
        if (!TeamHostPolicy.WritesToHost(decision))
            throw new TeamProtocolException("CONFIRMATION_REQUIRED", 400, "未经人工确认的草稿不得提交至团队主机。");

        var materialized = localSnippets is { Count: > 0 }
            ? localSnippets.Select(s => TeamSnippetMaterializer.Materialize(s, meta.DisplayName).Snippet).ToArray()
            : [];

        ValidatePublic(bodyText,materialized);
        var req = new TeamSubmitRequest(
            bodyText,
            materialized,
            HumanConfirmed: true,
            IsPublicMention: isPublicMention);
        return SendAuthedAsync<TeamSlotView>(HttpMethod.Post, "/team/api/submissions", meta, req, cancellationToken);
    }

    /// <summary>R-11. Optimistic-concurrency revision carrying expectedSlotVersion.</summary>
    internal Task<TeamSlotView> ReviseSlotAsync(
        TeamConnectionMetadata meta,
        string slotId,
        long expectedSlotVersion,
        string bodyText,
        IReadOnlyList<LocalSnippetSource>? localSnippets,
        bool humanConfirmed,
        CancellationToken cancellationToken = default)
    {
        if (!humanConfirmed)
            throw new TeamProtocolException("CONFIRMATION_REQUIRED", 400, "未经人工确认的修订不得发送至团队主机。");
        if (!canDraft()) throw new TeamProtocolException("PUBLIC_MENTION_REQUIRED",403,TeamHostPolicy.PrivateDisabledNotice);

        var materialized = localSnippets is { Count: > 0 }
            ? localSnippets.Select(s => TeamSnippetMaterializer.Materialize(s, meta.DisplayName).Snippet).ToArray()
            : [];

        ValidatePublic(bodyText,materialized);
        var req = new TeamReviseRequest(expectedSlotVersion, bodyText,
            localSnippets is null ? null : materialized, HumanConfirmed: true);
        return SendAuthedAsync<TeamSlotView>(
            HttpMethod.Post,
            $"/team/api/submissions/{Uri.EscapeDataString(slotId)}/revise",
            meta,
            req,
            cancellationToken);
    }

    internal Task<TeamParticipationPolicyDto> GetPolicyAsync(TeamConnectionMetadata meta, CancellationToken cancellationToken = default) =>
        SendAuthedAsync<TeamParticipationPolicyDto>(HttpMethod.Get, "/team/api/policy", meta, body: null, cancellationToken);

    internal Task<TeamParticipationPolicyDto> UpdatePolicyAsync(
        TeamConnectionMetadata meta,
        TeamPolicyUpdateRequest patch,
        CancellationToken cancellationToken = default) =>
        SendAuthedAsync<TeamParticipationPolicyDto>(HttpMethod.Post, "/team/api/policy", meta, patch, cancellationToken);

    internal Task<TeamMemberView[]> ListMembersAsync(TeamConnectionMetadata meta, CancellationToken cancellationToken = default) =>
        SendAuthedAsync<TeamMemberView[]>(HttpMethod.Get, "/team/api/members", meta, body: null, cancellationToken);

    internal Task<TeamInviteIssueResponse> IssueInviteAsync(
        TeamConnectionMetadata meta,
        TeamInviteIssueRequest request,
        CancellationToken cancellationToken = default) =>
        SendAuthedAsync<TeamInviteIssueResponse>(HttpMethod.Post, "/team/api/members/invites", meta, request, cancellationToken);

    internal Task<TeamMemberView> RevokeMemberAsync(
        TeamConnectionMetadata meta,
        string targetMemberId,
        CancellationToken cancellationToken = default) =>
        SendAuthedAsync<TeamMemberView>(
            HttpMethod.Post,
            $"/team/api/members/{Uri.EscapeDataString(targetMemberId)}/revoke",
            meta,
            body: new { },
            cancellationToken);

    internal Task<TeamCapabilitiesResponse> GetCapabilitiesAsync(TeamConnectionMetadata meta, CancellationToken cancellationToken = default) =>
        SendAuthedAsync<TeamCapabilitiesResponse>(HttpMethod.Get, "/team/api/capabilities", meta, body: null, cancellationToken);

    internal Task<TeamAgentPromptContext> GetAgentPromptPreviewAsync(TeamConnectionMetadata meta, CancellationToken cancellationToken = default) =>
        SendAuthedAsync<TeamAgentPromptContext>(HttpMethod.Get, "/team/api/agent-prompt-preview", meta, body: null, cancellationToken);

    private static void ValidatePublic(string text,IReadOnlyList<MaterializedSnippet> snippets)
    {
        var accepted=TeamSnippetMaterializer.ValidateSubmission(text,
            snippets.Select(s=>JsonSerializer.SerializeToElement(s,JsonOptions)).ToArray(),"");
        if (!accepted.Ok)
            throw new TeamProtocolException(accepted.ErrorCode ?? "INVALID_REFERENCE",400,"请先移除本机路径或改为摘录。");
    }

    private Task<T> SendAuthedAsync<T>(
        HttpMethod method,
        string path,
        TeamConnectionMetadata meta,
        object? body,
        CancellationToken cancellationToken)
    {
        if (!string.Equals(Origin,meta.TeamHostUrl,StringComparison.Ordinal))
            throw new TeamProtocolException("TEAM_CHANGED",403,"团队连接已更换，请重新加入。");
        var token = credentials.ResolveToken(Origin,meta.TeamHostId, meta.MemberId);
        return SendAsync<T>(method, path, body, token, cancellationToken);
    }

    private async Task<T> SendAsync<T>(
        HttpMethod method,
        string path,
        object? body,
        string? token,
        CancellationToken cancellationToken)
    {
        var uri = new Uri(baseUri, path);
        if (uri.GetLeftPart(UriPartial.Authority)!=Origin || !uri.AbsolutePath.StartsWith("/team/api/",StringComparison.Ordinal))
            throw new TeamProtocolException("BAD_INPUT",400,"团队请求地址无效。");
        using var request = new HttpRequestMessage(method, uri);
        if (!string.IsNullOrEmpty(token))
            request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", token);
        if (body is not null)
        {
            var json = JsonSerializer.Serialize(body, JsonOptions);
            request.Content = new StringContent(json, Encoding.UTF8, "application/json");
        }

        using var response = await http.SendAsync(request, cancellationToken).ConfigureAwait(false);
        var payload = await response.Content.ReadAsStringAsync(cancellationToken).ConfigureAwait(false);
        if (!response.IsSuccessStatusCode)
        {
            TeamErrorBody? err = null;
            try
            {
                err = JsonSerializer.Deserialize<TeamErrorBody>(payload, JsonOptions);
            }
            catch (JsonException)
            {
                // Ignore malformed error body and fall back to status code.
            }
            throw new TeamProtocolException(
                err?.Code ?? ((int)response.StatusCode).ToString(),
                (int)response.StatusCode,
                err?.Message ?? $"团队主机返回 {(int)response.StatusCode}",
                err?.CurrentSlot);
        }

        if (response.StatusCode == HttpStatusCode.NoContent || string.IsNullOrWhiteSpace(payload))
            throw new TeamProtocolException("EMPTY_RESPONSE", 502, "团队主机返回空响应。");

        return JsonSerializer.Deserialize<T>(payload, JsonOptions)
            ?? throw new TeamProtocolException("BAD_RESPONSE", 502, "团队主机响应解析失败。");
    }

    private static TeamActorKind ParseRole(string role) =>
        string.Equals(role, "organizer", StringComparison.OrdinalIgnoreCase)
            ? TeamActorKind.Organizer
            : TeamActorKind.Member;

    public void Dispose()
    {
        if (ownsHttp) http.Dispose();
    }
}
