package id.manna.print;

import com.fasterxml.jackson.databind.JsonNode;
import java.io.IOException;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.time.Duration;

final class PrintJobClient {
    private final String origin;
    private final HttpClient client = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(15))
        .followRedirects(HttpClient.Redirect.NEVER).build();

    PrintJobClient(String origin) { this.origin = origin; }

    JsonNode claim(String token) throws Exception {
        return request("/print-helper/claim", token, "{\"receiptLayout\":2}").path("document");
    }

    void acknowledge(String token, String status) throws Exception {
        request("/print-helper/status", token, "{\"status\":\"" + status + "\"}");
    }

    private JsonNode request(String path, String token, String body) throws Exception {
        var request = HttpRequest.newBuilder(URI.create(origin + path)).timeout(Duration.ofSeconds(30))
            .header("Authorization", "Bearer " + token).header("Content-Type", "application/json")
            .POST(HttpRequest.BodyPublishers.ofString(body)).build();
        var response = client.send(request, HttpResponse.BodyHandlers.ofInputStream());
        byte[] bytes;
        try (var stream = response.body()) { bytes = stream.readNBytes(600001); }
        if (bytes.length > 600000) throw new IOException("Dokumen terlalu besar");
        JsonNode json = Main.JSON.readTree(bytes);
        if (response.statusCode() != 200) {
            throw new IOException(json.path("error").asText("Tidak dapat mengambil dokumen. Klik cetak kembali dari POS."));
        }
        return json;
    }
}
