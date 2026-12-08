package id.manna.print;

import com.fasterxml.jackson.databind.JsonNode;
import java.io.IOException;
import java.util.List;
import java.util.regex.Pattern;

/** Presentation of the existing print payload, including older Helper server responses. */
final class ThermalDocumentText {
    private static final Pattern WHATSAPP = Pattern.compile("\\s*\\|\\s*WA:\\s*");

    private ThermalDocumentText() {}

    record Shop(String name, String address, String whatsapp) {}
    record Metadata(String label, String value, boolean bold) {}
    record ItemPrices(String unitPrice, String subtotal) {}

    static String value(JsonNode node, String key) {
        return node.path(key).asText("");
    }

    static boolean isWorkOrder(JsonNode data) throws IOException {
        if (data.path("schemaVersion").asInt() != 1) throw new IOException("Versi dokumen tidak didukung");
        return switch (value(data, "kind")) {
            case "work-order" -> true;
            case "invoice", "payment" -> false;
            default -> throw new IOException("Jenis dokumen tidak didukung");
        };
    }

    static Shop shop(JsonNode data) {
        String[] parts = WHATSAPP.split(value(data, "shopAddress"), 2);
        String phone = parts.length == 2 ? parts[1].strip() : "";
        phone = phone.replaceFirst("^(\\d{4})(\\d{4})(\\d{4})$", "$1 $2 $3");
        return new Shop(value(data, "shopName"), parts[0].strip(), phone.isEmpty() ? "" : "WA: " + phone);
    }

    static List<Metadata> metadata(JsonNode data, boolean workOrder) {
        String phone = displayed(value(data, "phone"));
        String date = compactDate(value(data, "date"));
        if (workOrder) return List.of(
            new Metadata("Tgl Order", date, false),
            new Metadata("Deadline", compactDate(value(data, "deadline")), true),
            new Metadata("Telp", phone, false));
        return List.of(
            new Metadata("Nota", displayed(value(data, "code")), false),
            new Metadata("Tanggal", date, false),
            new Metadata("Telp", phone, false),
            new Metadata("Customer", displayed(value(data, "customerName")), false));
    }

    private static String compactDate(String value) {
        return displayed(value.replaceFirst("\\s+WITA$", "").replaceFirst("(\\d{2})\\.(\\d{2})$", "$1:$2"));
    }

    private static String displayed(String value) { return value.isBlank() ? "—" : value; }

    static ItemPrices itemPrices(JsonNode item, boolean modern) {
        return modern ? new ItemPrices(value(item, "unitPrice"), value(item, "productSubtotal"))
            : new ItemPrices("—", value(item, "price").replaceFirst("^Rp[\\p{Zs}\\s]*", ""));
    }
}
