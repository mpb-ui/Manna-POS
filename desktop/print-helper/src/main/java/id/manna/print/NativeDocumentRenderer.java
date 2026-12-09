package id.manna.print;

import com.fasterxml.jackson.databind.JsonNode;
import java.io.IOException;
import java.util.List;

import static id.manna.print.EscPosEncoder.Align.*;
import static id.manna.print.EscPosEncoder.Style.*;
import static id.manna.print.ThermalDocumentText.value;

/** The native counterpart of ReceiptRenderer. All amounts and production details come from the print payload. */
final class NativeDocumentRenderer {
    private static final int WORK_ORDER_BITMAP_FEED_DOTS = 6;
    private final EscPosProfile profile;
    private final EscPosProfile.Font font;
    private final EscPosEncoder encoder;
    private final HybridBitmapText bitmap;

    record Document(EscPosProfile profile, EscPosProfile.Font font, byte[] data, List<EscPosEncoder.PreviewLine> lines,
                    List<EscPosEncoder.PreviewRaster> rasters, List<EscPosEncoder.PreviewFeed> feeds) {}

    private NativeDocumentRenderer(PrinterSettings settings) throws IOException {
        profile = settings.profile();
        font = settings.nativeFont();
        encoder = new EscPosEncoder(profile, font);
        bitmap = HybridBitmapText.load();
    }

    static Document render(JsonNode data, PrinterSettings settings) throws IOException {
        boolean workOrder = ThermalDocumentText.isWorkOrder(data);
        var renderer = new NativeDocumentRenderer(settings);
        if (workOrder) renderer.workOrder(data);
        else renderer.receipt(data);
        var encoder = renderer.encoder;
        encoder.finish(settings.autoCutter());
        return new Document(settings.profile(), settings.nativeFont(), encoder.bytes(), encoder.styledPreviewLines(),
            encoder.previewRasters(), encoder.previewFeeds());
    }

    private void line(EscPosEncoder.Style style, EscPosEncoder.Align alignment, String text) {
        if (!text.isEmpty()) {
            for (String row : text.split("\\R", -1)) encoder.line(font, style, alignment, row);
        }
    }

    private void rule(boolean dashed) {
        int width = profile.columns(font, 1);
        line(NORMAL, LEFT, dashed ? "- ".repeat((width + 1) / 2).stripTrailing() : "-".repeat(width));
    }

    private void metadata(JsonNode data, boolean workOrder) {
        var metadata = ThermalDocumentText.metadata(data, workOrder);
        int width = metadata.stream().mapToInt(row -> row.label().length()).max().orElseThrow();
        String continuation = " ".repeat(width + 3);
        for (var row : metadata) {
            String prefix = row.label() + " ".repeat(width - row.label().length()) + " : ";
            encoder.prefixedLines(row.bold() ? BOLD : NORMAL, prefix, continuation, row.value());
        }
    }

    private void receipt(JsonNode data) throws IOException {
        int sectionGap = profile.dotsFromMillimeters(2);
        int detailGap = profile.dotsFromMillimeters(1.5);
        var shop = ThermalDocumentText.shop(data);
        encoder.documentRaster(DiagnosticPrint.logo(profile), CENTER, sectionGap);
        line(BOLD, CENTER, shop.name());
        line(NORMAL, CENTER, shop.address());
        line(NORMAL, CENTER, shop.whatsapp());
        line(BOLD, CENTER, value(data, "warning"));
        rule(false);
        metadata(data, false);
        rule(false);
        if (!data.path("items").isEmpty()) {
            encoder.columns(font, BOLD, "HARGA", "JUMLAH", "SUBTOTAL");
            rule(false);
        }
        boolean modern = data.path("receiptLayout").asInt() == 2;
        boolean first = true;
        for (var item : data.path("items")) {
            if (!first) encoder.documentFeed(sectionGap);
            receiptItem(item, modern);
            first = false;
        }
        if (!first) rule(false);
        for (var row : data.path("rows")) {
            String label = value(row, "label"), amount = value(row, "value");
            if (value(row, "style").equals("grand")) {
                var total = bitmap.total(profile, font, HybridBitmapText.APPROVED_INCREASE_POINTS, label, amount);
                if (total.layout() == HybridBitmapText.Layout.NATIVE_BOLD) {
                    encoder.columns(font, BOLD, label, "", amount);
                    encoder.documentFeed(detailGap);
                } else {
                    encoder.documentRaster(total.bitmap(), LEFT, detailGap);
                }
            } else {
                encoder.columns(font, NORMAL, label, "", amount);
            }
        }
        for (var message : data.path("messages")) line(NORMAL, LEFT, message.asText());
        rule(false);
        if (data.path("sequence").isNumber()) line(NORMAL, LEFT, "Pembayaran ke: " + value(data, "sequence"));
        line(NORMAL, LEFT, "Cashier: " + value(data, "cashier"));
        String status = value(data, "status");
        if (status.equals("Lunas") || status.equals("Belum Lunas")) {
            encoder.documentRaster(bitmap.leftAligned(profile, status), LEFT, 0);
        } else {
            line(BOLD, LEFT, status);
        }
        line(NORMAL, LEFT, value(data, "reference"));
        String footer = value(data, "footer"), slogan = value(data, "slogan");
        if (!footer.isEmpty()) {
            encoder.documentFeed(sectionGap);
            line(NORMAL, CENTER, footer);
            if (!slogan.isEmpty()) encoder.documentFeed(detailGap);
        }
        line(BOLD, CENTER, slogan);
    }

    private void receiptItem(JsonNode item, boolean modern) {
        line(BOLD, LEFT, value(item, "name"));
        for (var detail : item.path("details")) line(NORMAL, LEFT, detail.asText());
        String note = value(item, "note").strip();
        if (!note.isEmpty()) line(NORMAL, LEFT, "Catatan: " + note);
        var prices = ThermalDocumentText.itemPrices(item, modern);
        encoder.columns(font, NORMAL, prices.unitPrice(), value(item, "quantity"), prices.subtotal(), true);
        if (!modern || item.path("additionalCharges").isEmpty()) return;
        for (var charge : item.path("additionalCharges")) {
            encoder.columns(font, NORMAL, "+ " + value(charge, "name").stripLeading(), "", value(charge, "subtotal"));
            for (String key : List.of("calculation", "note")) {
                String detail = value(charge, key);
                if (detail.isBlank()) continue;
                for (String paragraph : detail.split("\\R", -1)) encoder.line(font, NORMAL, LEFT, paragraph.stripLeading());
            }
        }
    }

    private void workOrder(JsonNode data) {
        encoder.heading(NORMAL, value(data, "code"), "WORK ORDER", true);
        encoder.documentRaster(bitmap.leftAligned(profile, value(data, "customerName")), LEFT, WORK_ORDER_BITMAP_FEED_DOTS);
        line(BOLD, CENTER, value(data, "warning"));
        rule(false);
        metadata(data, true);
        rule(false);
        boolean first = true;
        for (var item : data.path("items")) {
            if (!first) rule(true);
            encoder.heading(BOLD, value(item, "name"), value(item, "quantity"), false);
            for (var detail : item.path("details")) line(NORMAL, LEFT, detail.asText());
            String note = value(item, "note");
            if (!note.isBlank()) workNote(note);
            first = false;
        }
        if (!first) rule(false);
    }

    private void workNote(String note) {
        String prefix = profile.codePage().charset.newEncoder().canEncode("│") ? "│ " : "  ";
        line(BOLD, LEFT, prefix + "Catatan:");
        for (String paragraph : note.split("\\R", -1)) encoder.prefixedLines(NORMAL, prefix, prefix, paragraph);
    }
}
