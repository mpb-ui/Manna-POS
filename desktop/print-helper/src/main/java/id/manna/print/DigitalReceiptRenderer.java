package id.manna.print;

import com.fasterxml.jackson.databind.JsonNode;
import java.awt.AlphaComposite;
import java.awt.BasicStroke;
import java.awt.Color;
import java.awt.Font;
import java.awt.FontFormatException;
import java.awt.Graphics2D;
import java.awt.RenderingHints;
import java.awt.font.FontRenderContext;
import java.awt.font.LineBreakMeasurer;
import java.awt.font.TextAttribute;
import java.awt.font.TextLayout;
import java.awt.geom.Line2D;
import java.awt.geom.Rectangle2D;
import java.awt.image.BufferedImage;
import java.io.IOException;
import java.text.AttributedString;
import java.text.BreakIterator;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import javax.imageio.ImageIO;

import static id.manna.print.ThermalDocumentText.value;

/** Customer copies use the POS document values and their own proportional layout. */
final class DigitalReceiptRenderer {
    static final int WIDTH = 380;
    static final int EXPORT_SCALE = 3;
    private static final int PADDING = 20;
    private static final int LOGO_WIDTH = 160;
    private static final int RIGHT = WIDTH - PADDING;
    private static final int CONTENT = RIGHT - PADDING;
    private static final int COLUMN_GAP = 8;
    private static final Color PRIMARY = new Color(0x202124);
    private static final Color SECONDARY = new Color(0x52606D);
    private static final Color DIVIDER = new Color(0xB9BEC4);
    private static final FontRenderContext METRICS = new FontRenderContext(null, true, true);
    private static final Locale INDONESIAN = Locale.forLanguageTag("id-ID");
    private static final long MAX_IMAGE_BYTES = 64L * 1024 * 1024;
    private static final int MAX_IMAGE_HEIGHT = 32_767;

    enum Align { LEFT, CENTER, RIGHT }

    record TextLine(String text, TextLayout shape, Font font, Color color, float x, float baseline) {
        Rectangle2D ink() {
            Rectangle2D bounds = shape.getBounds();
            return new Rectangle2D.Double(x + bounds.getX(), baseline + bounds.getY(), bounds.getWidth(), bounds.getHeight());
        }
    }

    private record Glyphs(String text, TextLayout shape) {
        float left() { return (float) Math.min(0, shape.getBounds().getMinX()); }
        float width() { return (float) Math.max(shape.getAdvance(), shape.getBounds().getMaxX()) - left(); }
    }

    record Layout(List<TextLine> lines, List<Float> dividers, BufferedImage logo, float logoHeight, int height) {
        void paint(Graphics2D graphics) {
            var g = (Graphics2D) graphics.create();
            try {
                g.setRenderingHint(RenderingHints.KEY_TEXT_ANTIALIASING, RenderingHints.VALUE_TEXT_ANTIALIAS_ON);
                g.setRenderingHint(RenderingHints.KEY_FRACTIONALMETRICS, RenderingHints.VALUE_FRACTIONALMETRICS_ON);
                g.setRenderingHint(RenderingHints.KEY_ANTIALIASING, RenderingHints.VALUE_ANTIALIAS_ON);
                g.setRenderingHint(RenderingHints.KEY_INTERPOLATION, RenderingHints.VALUE_INTERPOLATION_BICUBIC);
                g.setColor(Color.WHITE);
                g.fillRect(0, 0, WIDTH, height);
                g.drawImage(logo, (WIDTH - LOGO_WIDTH) / 2, PADDING, LOGO_WIDTH, Math.round(logoHeight), null);
                g.setStroke(new BasicStroke(1, BasicStroke.CAP_BUTT, BasicStroke.JOIN_MITER, 10, new float[]{3, 3}, 0));
                g.setColor(DIVIDER);
                for (float y : dividers) g.draw(new Line2D.Float(PADDING, y, RIGHT, y));
                var clip = g.getClipBounds();
                float top = clip == null ? 0 : clip.y - 28;
                float bottom = clip == null ? height : clip.y + clip.height + 28;
                for (var line : lines) {
                    if (line.baseline() < top || line.baseline() > bottom) continue;
                    g.setColor(line.color());
                    line.shape().draw(g, line.x(), line.baseline());
                }
            } finally { g.dispose(); }
        }

        BufferedImage image(int scale, long byteLimit) throws IOException {
            if (!fits(scale, byteLimit)) throw new IOException("Resolusi melebihi batas gambar.");
            var image = new BufferedImage(WIDTH * scale, height * scale, BufferedImage.TYPE_INT_RGB);
            var g = image.createGraphics();
            try {
                g.scale(scale, scale);
                paint(g);
            } finally { g.dispose(); }
            return image;
        }

        boolean fits(int scale, long byteLimit) {
            return scale >= 1 && scale <= EXPORT_SCALE && imageBytes(height, scale) <= byteLimit
                && (long) height * scale <= MAX_IMAGE_HEIGHT;
        }

        int exportScale(long byteLimit) {
            for (int scale = EXPORT_SCALE; scale >= 1; scale--) if (fits(scale, byteLimit)) return scale;
            return 0;
        }
    }

    private record Assets(Font regular, Font semibold, Font bold, BufferedImage logo) {}
    private static Assets assets;

    private final Assets resources;
    private final List<TextLine> lines = new ArrayList<>();
    private final List<Float> dividers = new ArrayList<>();
    private final Font small, body, title, emphasis, smallStrong, large;
    private final float logoHeight;
    private float y = PADDING;

    private DigitalReceiptRenderer(Assets resources) {
        this.resources = resources;
        logoHeight = (float) LOGO_WIDTH * resources.logo().getHeight() / resources.logo().getWidth();
        small = resources.regular().deriveFont(11f);
        body = resources.regular().deriveFont(12f);
        title = resources.bold().deriveFont(14f);
        emphasis = resources.semibold().deriveFont(12f);
        smallStrong = resources.semibold().deriveFont(11f);
        large = resources.bold().deriveFont(20f);
    }

    static boolean supports(JsonNode data) {
        return data.path("schemaVersion").asInt() == 1
            && List.of("invoice", "payment").contains(value(data, "kind"));
    }

    static Layout layout(JsonNode data) throws IOException {
        if (!supports(data)) throw new IOException("Jenis nota ini belum mendukung Digital Preview.");
        var builder = new DigitalReceiptRenderer(assets());
        builder.receipt(data);
        return new Layout(List.copyOf(builder.lines), List.copyOf(builder.dividers),
            builder.resources.logo(), builder.logoHeight, (int) Math.ceil(builder.y + PADDING));
    }

    static long clipboardByteLimit() {
        Runtime vm = Runtime.getRuntime();
        long heapHeadroom = vm.maxMemory() - (vm.totalMemory() - vm.freeMemory());
        // Windows may hold more than one pixel buffer during image publication.
        return Math.max(0, Math.min(MAX_IMAGE_BYTES, Math.min(vm.maxMemory() / 4, heapHeadroom / 3)));
    }

    static long imageBytes(int height, int scale) {
        return 4L * WIDTH * height * scale * scale;
    }

    private static synchronized Assets assets() throws IOException {
        if (assets != null) return assets;
        var regular = font("Regular", "IBMPlexSans");
        var semibold = font("SemiBold", "IBMPlexSans-SmBld");
        var bold = font("Bold", "IBMPlexSans-Bold");
        try (var in = DigitalReceiptRenderer.class.getResourceAsStream("/manna-logo.png")) {
            BufferedImage original;
            if (in == null || (original = ImageIO.read(in)) == null) throw new IOException("Logo digital tidak tersedia.");
            var logo = new BufferedImage(original.getWidth(), original.getHeight(), BufferedImage.TYPE_INT_ARGB);
            var g = logo.createGraphics();
            try {
                g.drawImage(original, 0, 0, null);
                g.setComposite(AlphaComposite.SrcIn);
                g.setColor(Color.BLACK);
                g.fillRect(0, 0, logo.getWidth(), logo.getHeight());
            } finally { g.dispose(); }
            assets = new Assets(regular, semibold, bold, logo);
            return assets;
        }
    }

    private static Font font(String weight, String postScriptName) throws IOException {
        String name = "IBMPlexSans-" + weight;
        try (var in = DigitalReceiptRenderer.class.getResourceAsStream("/fonts/ibm-plex-sans/" + name + ".ttf")) {
            if (in == null) throw new IOException("IBM Plex Sans " + weight + " tidak tersedia.");
            var font = Font.createFont(Font.TRUETYPE_FONT, in);
            if (!postScriptName.equals(font.getPSName())) throw new IOException("Resource IBM Plex Sans " + weight + " tidak valid.");
            return font;
        } catch (FontFormatException error) { throw new IOException("Format font IBM Plex Sans tidak valid.", error); }
    }

    private void receipt(JsonNode data) {
        y += logoHeight + 9;
        var shop = ThermalDocumentText.shop(data);
        paragraph(shop.name(), title, PRIMARY, Align.CENTER);
        paragraph(shop.address(), body, SECONDARY, Align.CENTER);
        paragraph(shop.whatsapp(), body, SECONDARY, Align.CENTER);
        paragraph(value(data, "warning"), emphasis, PRIMARY, Align.CENTER);
        divider();
        metadata(data);
        divider();
        boolean hasItems = !data.path("items").isEmpty();
        if (hasItems) {
            prices("HARGA", "JUMLAH", "SUBTOTAL", true);
            divider();
        }
        boolean modern = data.path("receiptLayout").asInt() == 2;
        boolean first = true;
        for (var item : data.path("items")) {
            if (!first) y += 11;
            item(item, modern);
            first = false;
        }
        if (hasItems) divider();
        for (var row : data.path("rows")) {
            String label = value(row, "label");
            boolean grand = value(row, "style").equals("grand");
            Font font = grand ? large : label.startsWith("Sisa ") ? emphasis : body;
            amountRow(label, value(row, "value"), font, grand);
            if (grand) y += 5;
        }
        for (var message : data.path("messages")) paragraph(message.asText(), body, SECONDARY, Align.LEFT);
        divider();
        if (data.path("sequence").isNumber()) paragraph("Pembayaran ke: " + value(data, "sequence"), body, PRIMARY, Align.LEFT);
        paragraph("Cashier: " + value(data, "cashier"), body, PRIMARY, Align.LEFT);
        y += 4;
        paragraph(value(data, "status"), large, PRIMARY, Align.LEFT);
        paragraph(value(data, "reference"), small, SECONDARY, Align.LEFT);
        y += 11;
        paragraph(value(data, "footer"), small, SECONDARY, Align.CENTER);
        y += 5;
        paragraph(value(data, "slogan"), emphasis, PRIMARY, Align.CENTER);
    }

    private void metadata(JsonNode data) {
        var rows = ThermalDocumentText.metadata(data, false);
        float labelWidth = (float) Math.ceil(rows.stream().mapToDouble(row -> width(row.label(), body)).max().orElseThrow());
        float punctuation = PADDING + labelWidth + 8;
        float start = punctuation + width(":", body) + 8;
        for (var row : rows) {
            block(row.label(), body, SECONDARY, Align.LEFT, PADDING, labelWidth + 2, y);
            block(":", body, SECONDARY, Align.LEFT, punctuation, 7, y);
            Font font = row.label().equals("Nota") || row.label().equals("Customer") ? emphasis : body;
            y += block(row.value(), font, PRIMARY, Align.LEFT, start, RIGHT - start, y);
        }
    }

    private void item(JsonNode item, boolean modern) {
        paragraph(value(item, "name"), title, PRIMARY, Align.LEFT);
        for (var detail : item.path("details")) paragraph(detail.asText(), body, PRIMARY, Align.LEFT);
        String note = value(item, "note").strip();
        if (!note.isEmpty()) paragraph("Catatan: " + note, body, SECONDARY, Align.LEFT);
        var prices = ThermalDocumentText.itemPrices(item, modern);
        prices(prices.unitPrice(), value(item, "quantity"), prices.subtotal(), false);
        if (!modern) return;
        for (var charge : item.path("additionalCharges")) {
            amountRow("+ " + value(charge, "name").stripLeading(), value(charge, "subtotal"), body, false);
            for (String key : List.of("calculation", "note")) {
                paragraph(value(charge, key).strip(), small, SECONDARY, Align.LEFT);
            }
        }
    }

    private void prices(String price, String quantity, String subtotal, boolean header) {
        Font font = header ? smallStrong : body;
        Color color = header ? SECONDARY : PRIMARY;
        float a = block(price, font, color, Align.LEFT, PADDING, 99, y);
        float b = block(quantity, font, color, Align.CENTER, 127, 126, y);
        float c = block(subtotal, header ? font : emphasis, color, Align.RIGHT, 261, RIGHT - 261, y);
        y += Math.max(a, Math.max(b, c));
    }

    private void amountRow(String label, String number, Font font, boolean grand) {
        // Keep the right boundary fixed. A very large Grand Total gets a full-width
        // amount row so all digits retain the approved size.
        float numberWidth = width(number, font);
        float labelWidth = width(label, font);
        float room = CONTENT - numberWidth - COLUMN_GAP;
        if (grand && labelWidth > room) {
            paragraph(label, font, PRIMARY, Align.LEFT);
            paragraph(number, font, PRIMARY, Align.RIGHT);
            return;
        }
        float valueBox = Math.min(172, Math.max(100, (float) Math.ceil(numberWidth + 2)));
        if (grand) valueBox = (float) Math.ceil(numberWidth + 1);
        float a = block(label, font, PRIMARY, Align.LEFT, PADDING, CONTENT - valueBox - COLUMN_GAP, y);
        float b = block(number, font, PRIMARY, Align.RIGHT, RIGHT - valueBox, valueBox, y);
        y += Math.max(a, b);
    }

    private void divider() {
        y += 9;
        dividers.add((float) Math.floor(y) + 0.5f);
        y += 10;
    }

    private void paragraph(String text, Font font, Color color, Align alignment) {
        y += block(text, font, color, alignment, PADDING, CONTENT, y);
    }

    private float block(String text, Font font, Color color, Align alignment, float x, float width, float top) {
        if (text.isBlank()) return 0;
        float height = 0;
        float standard = (float) Math.ceil(font.getSize2D() * 1.43);
        for (String paragraph : text.replace('\t', ' ').split("\\R", -1)) {
            String trimmed = paragraph.strip();
            if (trimmed.isEmpty()) {
                height += standard;
                continue;
            }
            var styled = new AttributedString(trimmed);
            styled.addAttribute(TextAttribute.FONT, font);
            var breaker = new LineBreakMeasurer(styled.getIterator(), BreakIterator.getLineInstance(INDONESIAN), METRICS);
            while (breaker.getPosition() < trimmed.length()) {
                int start = breaker.getPosition();
                var shape = breaker.nextLayout(Math.max(1, width - 1));
                String part = trimmed.substring(start, breaker.getPosition()).strip();
                if (part.isEmpty()) continue;
                if (part.length() != breaker.getPosition() - start) shape = new TextLayout(part, font, METRICS);
                var glyphs = new Glyphs(part, shape);
                var bounds = shape.getBounds();
                float ascent = (float) Math.max(shape.getAscent(), -bounds.getMinY());
                float descent = (float) Math.max(shape.getDescent(), bounds.getMaxY());
                float lineHeight = Math.max(standard, ascent + descent + shape.getLeading());
                float inset = switch (alignment) {
                    case LEFT -> 0;
                    case CENTER -> (width - glyphs.width()) / 2;
                    case RIGHT -> width - glyphs.width();
                };
                float baseline = top + height + ascent + (lineHeight - ascent - descent) / 2;
                lines.add(new TextLine(part, shape, font, color, x + inset - glyphs.left(), baseline));
                height += lineHeight;
            }
        }
        return height;
    }

    private static float width(String text, Font font) {
        return text.isEmpty() ? 0 : new Glyphs(text, new TextLayout(text, font, METRICS)).width();
    }
}
