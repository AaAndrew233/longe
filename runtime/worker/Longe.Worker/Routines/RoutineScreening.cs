using System.Text;
using System.Text.Json;
using Longe.Agent.Core.Security;
using Longe.Worker.Storage;

namespace Longe.Worker.Routines;

/// <summary>R-14. A schedule confirmation cannot confirm a credential or approve a later tool response.</summary>
internal static class RoutineScreening
{
    internal const string PromptBlocked = "例行包含疑似机密，未获准运行。请删除或脱敏后重新设置。";

    internal static ScreeningResult Outbound(WorkerRoutineRecord routine) =>
        CredentialPhishingScreener.ScreenOutboundShapes($"{routine.Name}\n{routine.PromptText}\n{routine.PrecheckToolName}");

    internal static ScreeningResult Inbound(string? text)
    {
        var first = Check(text);
        if (first.IsBlocked || text is null || !text.Contains('\\')) return first;
        // A tool may return JSON containing escaped Chinese characters. Keep the wire
        // representation intact for legitimate users, but inspect the displayed fields too.
        try
        {
            using var document = JsonDocument.Parse(text);
            var decoded = new StringBuilder();
            Collect(document.RootElement, decoded);
            var fields = Check(decoded.ToString());
            return fields.Severity > first.Severity ? fields : first;
        }
        catch (JsonException) { return first; }
    }

    private static ScreeningResult Check(string? text)
    {
        var secret = CredentialPhishingScreener.ScreenOutboundShapes(text);
        return secret.IsBlocked ? secret : CredentialPhishingScreener.ScreenInbound(text);
    }

    private static void Collect(JsonElement item, StringBuilder output)
    {
        switch (item.ValueKind)
        {
            case JsonValueKind.Object:
                foreach (var property in item.EnumerateObject())
                {
                    output.AppendLine(property.Name);
                    Collect(property.Value, output);
                }
                break;
            case JsonValueKind.Array:
                foreach (var child in item.EnumerateArray()) Collect(child, output);
                break;
            case JsonValueKind.String:
                output.AppendLine(item.GetString());
                break;
        }
    }
}
