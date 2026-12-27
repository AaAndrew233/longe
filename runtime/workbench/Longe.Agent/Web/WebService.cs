using System.Security.Cryptography;
using System.Text.Json;
using Longe.LocalStorage;

namespace Longe.Agent;

internal sealed record WebConfiguration(string? Endpoint, string Revision);
internal sealed record WebSettingsInput(string Action, string Revision, string? Endpoint = null,
    string? Secret = null, string? Session = null, string? Permission = null);

// R-5/R-8. Only the bundled workbench receives this service. A setting stores a public URL and
// a new version, never a credential. The keychain partition is bound to both of those fields.
internal sealed class WebService
{
    private const string ServiceName = "ai.longe.workbench.web-search";
    private readonly Func<string, IDeviceSecret> vault;
    private readonly string folder;
    private string SettingsFile => Path.Combine(folder, "web-search.json");
    internal WebConfiguration Config { get; private set; }
    internal bool Available { get; }
    // A saved endpoint is not proof that its versioned device credential still exists. No probe at
    // startup. Once a key disappears, re-saving settings is required to mint a fresh permission scope.
    private bool missing;
    internal bool Configured
    {
        get
        {
            if (!Available || Config.Endpoint == null || missing) return false;
            try { if (Key(Config).IsPresent()) return true; }
            catch (DeskError) { }
            missing = true;
            return false;
        }
    }
    internal WebReader Reader { get; }

    internal WebService(DeskBinding binding, Func<string, IDeviceSecret>? secrets = null, WebReader? reader = null)
    {
        folder = binding.Providers == null ? Path.Combine(Wire.Absolute(binding.Store), "connection") : Wire.Absolute(binding.Providers.Folder);
        vault = secrets ?? (place => OperatingSystem.IsLinux() ? new LinuxSecretService(place, ServiceName, "Longe · 搜索服务") :
            new DeviceKeychain(place, ServiceName));
        Reader = reader ?? new WebReader();
        Available = vault(Wire.Digest(new { folder, service = ServiceName })).Available;
        Config = new(null, Wire.Id());
        if (!File.Exists(SettingsFile)) return;
        try
        {
            var loaded = JsonSerializer.Deserialize<WebConfiguration>(Wire.Read(SettingsFile, 16 * 1024), Wire.Json);
            if (loaded != null && Wire.ValidId(loaded.Revision) &&
                (loaded.Endpoint == null || WebTarget.TryParse(loaded.Endpoint, true, out _))) Config = loaded;
        }
        catch (Exception e) when (e is IOException or JsonException or DeskError or UnauthorizedAccessException)
        {
            // A damaged optional setting never enables the tools or blocks opening unrelated conversations.
        }
    }

    private IDeviceSecret Key(WebConfiguration configuration) =>
        vault(Wire.Digest(new { folder, service = ServiceName, configuration.Endpoint, configuration.Revision }));

    internal void Disable(WebConfiguration failed)
    {
        if (Config == failed) missing = true;
    }

    internal string Credential(WebConfiguration configuration)
    {
        var bytes = Key(configuration).Resolve();
        try { DeviceKeychain.Check(bytes); return Wire.Utf8.GetString(bytes); }
        finally { CryptographicOperations.ZeroMemory(bytes); }
    }

    internal void Update(WebSettingsInput input)
    {
        if (input.Revision != Config.Revision) throw new DeskError("STALE");
        if (!Available) throw new DeskError("NO_KEYCHAIN");
        WebConfiguration next;
        if (input.Action == "clear") next = new(null, Wire.Id());
        else if (input.Action == "save" && input.Endpoint != null && WebTarget.TryParse(input.Endpoint, true, out var endpoint) &&
            input.Secret is { Length: > 0 and <= 4096 }) next = new(endpoint.AbsoluteUri, Wire.Id());
        else throw new DeskError("BAD_INPUT");
        OwnerOnlyPath.EnsureDirectory(folder);
        if (next.Endpoint != null)
        {
            var bytes = Wire.Utf8.GetBytes(input.Secret!);
            try { DeviceKeychain.Check(bytes); Key(next).Save(bytes); }
            finally { CryptographicOperations.ZeroMemory(bytes); }
        }
        try
        {
            // Remove the previous credential before making a new configuration usable. On storage failure
            // leave the old configuration disabled in memory and never write the key to a fallback file.
            if (Config.Endpoint != null) Key(Config).Clear();
            Config = new(null, Wire.Id());
            Wire.Write(SettingsFile, JsonSerializer.SerializeToUtf8Bytes(next, Wire.Json));
            Config = next;
            missing = false;
        }
        catch
        {
            if (next.Endpoint != null) Key(next).Clear();
            throw;
        }
    }
}

// The lifetime of a permission is a single conversation under one application generation and service revision.
internal sealed class WebSession(string session, WebConfiguration config)
{
    internal readonly string Session = session;
    internal readonly string Permission = Wire.Id();
    internal readonly WebConfiguration Configuration = config;
    internal string? GrantId;
    // Bind live permission to the durable decision as well as the session id. D-113 permits re-creation.
    internal bool GrantedTo(Conversation s) => !s.ReadOnly && !s.Archived && Session == s.Id &&
        !Revoke.IsCancellationRequested && GrantId != null && s.Grants.TryGetValue(GrantId, out var ledger) &&
        ledger.State == GrantState.Consumed;
    internal readonly CancellationTokenSource Revoke = new();
}

internal sealed record WebReview(WebRequestData Request, WebDecision Scope, string Service);
