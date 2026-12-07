package id.manna.print;

import com.fasterxml.jackson.databind.JsonNode;
import java.awt.Color;
import java.awt.Font;
import java.awt.GraphicsEnvironment;
import java.awt.font.FontRenderContext;
import java.awt.geom.AffineTransform;
import java.awt.image.BufferedImage;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.util.ArrayList;
import java.util.EnumMap;
import java.util.List;
import java.util.Map;
import javax.imageio.ImageIO;
import net.sf.jasperreports.engine.JasperPrint;
import net.sf.jasperreports.engine.base.JRBasePrintImage;
import net.sf.jasperreports.engine.base.JRBasePrintLine;
import net.sf.jasperreports.engine.base.JRBasePrintPage;
import net.sf.jasperreports.engine.base.JRBasePrintText;
import net.sf.jasperreports.engine.type.HorizontalTextAlignEnum;
import net.sf.jasperreports.engine.type.LineStyleEnum;
import net.sf.jasperreports.engine.type.ScaleImageEnum;
import net.sf.jasperreports.engine.type.VerticalTextAlignEnum;
import net.sf.jasperreports.renderers.SimpleDataRenderer;

import static net.sf.jasperreports.engine.type.HorizontalTextAlignEnum.*;

/** A measured 80 mm Jasper page with a 72 mm content area. */
public final class ReceiptRenderer {
    static final int PAGE_WIDTH = 227, LEFT = 11, WIDTH = 204, MAX_HEIGHT = 14000;
    private static final float BODY = 9f, ITEM_NAME = 9.75f, SMALL = 8.25f, TOTAL = 12f;
    private static final int PRICE_WIDTH = 71, QUANTITY_WIDTH = 61;

    private enum Weight {
        MEDIUM("Medium"), SEMIBOLD("SemiBold"), BOLD("Bold");

        final String family;
        final String resource;

        Weight(String name) {
            family = "Roboto Mono " + name;
            resource = "/fonts/RobotoMono-" + name + ".ttf";
        }
    }

    private final JasperPrint report = new JasperPrint();
    private final JRBasePrintPage page = new JRBasePrintPage();
    private final Map<Weight, Font> fonts = new EnumMap<>(Weight.class);
    private final FontRenderContext frc = new FontRenderContext(new AffineTransform(), true, true);
    private int y = 11;

    public ReceiptRenderer() throws Exception {
        for (Weight weight : Weight.values()) {
            try (InputStream in = getClass().getResourceAsStream(weight.resource)) {
                if (in == null) throw new IOException(weight.family + " tidak tersedia.");
                Font font = Font.createFont(Font.TRUETYPE_FONT, in);
                if (!font.getFontName(java.util.Locale.ROOT).equals(weight.family)) {
                    throw new IOException("Font struk berbeda dari " + weight.family);
                }
                fonts.put(weight, font);
                GraphicsEnvironment.getLocalGraphicsEnvironment().registerFont(font);
            }
        }
        report.setPageWidth(PAGE_WIDTH);
        report.setLeftMargin(LEFT);
        report.setRightMargin(PAGE_WIDTH - LEFT - WIDTH);
        report.setTopMargin(11);
        report.setBottomMargin(11);
        report.addPage(page);
    }

    private static String value(JsonNode node, String key) {
        return node.path(key).asText("");
    }

    private Font font(Weight weight, float size) {
        return fonts.get(weight).deriveFont(size);
    }

    private double width(String text, Weight weight, float size) {
        return font(weight, size).getStringBounds(text, frc).getWidth();
    }

    private List<String> wrap(String input, int maxWidth, Weight weight, float size) {
        List<String> result = new ArrayList<>();
        for (String paragraph : input.replace("\r", "").split("\n", -1)) {
            String line = "";
            for (String word : paragraph.replace('\u00a0', ' ').split(" +")) {
                String candidate = line.isEmpty() ? word : line + " " + word;
                if (width(candidate, weight, size) <= maxWidth - 1) {
                    line = candidate;
                    continue;
                }
                if (!line.isEmpty()) result.add(line);
                line = "";
                for (int cp : word.codePoints().toArray()) {
                    String character = new String(Character.toChars(cp));
                    if (!line.isEmpty() && width(line + character, weight, size) > maxWidth - 1) {
                        result.add(line);
                        line = "";
                    }
                    line += character;
                }
            }
            result.add(line);
        }
        return result;
    }

    private int text(String content, int x, int top, int w, float size, Weight weight, HorizontalTextAlignEnum align) {
        List<String> lines = wrap(content, w, weight, size);
        float lineHeight = Math.max(size * 1.35f, font(weight, size).getLineMetrics("Manna", frc).getHeight());
        int height = (int) Math.ceil(lines.size() * lineHeight);
        JRBasePrintText el = new JRBasePrintText(report.getDefaultStyleProvider());
        el.setX(x);
        el.setY(top);
        el.setWidth(w);
        el.setHeight(height);
        el.setFontName(weight.family);
        el.setBold(false);
        el.setItalic(false);
        el.setFontSize(size);
        el.setText(String.join("\n", lines));
        el.setTextHeight(height);
        el.setLineSpacingFactor(1f);
        el.setLeadingOffset(0);
        el.setHorizontalTextAlign(align);
        el.setVerticalTextAlign(VerticalTextAlignEnum.TOP);
        el.setForecolor(Color.BLACK);
        el.setMarkup("none");
        page.addElement(el);
        return height;
    }

    private void paragraph(String value, float size, Weight weight, HorizontalTextAlignEnum align) {
        if (!value.isEmpty()) y += text(value, LEFT, y, WIDTH, size, weight, align);
    }

    private void rule(boolean dashed, int before, int after) {
        y += before;
        JRBasePrintLine el = new JRBasePrintLine(report.getDefaultStyleProvider());
        el.setX(LEFT);
        el.setY(y);
        el.setWidth(WIDTH);
        el.setHeight(0);
        el.getLinePen().setLineWidth(.6f);
        if (dashed) el.getLinePen().setLineStyle(LineStyleEnum.DASHED);
        page.addElement(el);
        y += after;
    }

    private void rule(boolean dashed) {
        rule(dashed, 6, 7);
    }

    private void meta(String label, String value, boolean bold) {
        int left = text(label, LEFT, y, 55, BODY, Weight.MEDIUM, LEFT_ALIGN);
        int right = text(value, LEFT + 60, y, WIDTH - 60, BODY, bold ? Weight.BOLD : Weight.MEDIUM, RIGHT);
        y += Math.max(left, right) + 2;
    }

    private static final HorizontalTextAlignEnum LEFT_ALIGN = HorizontalTextAlignEnum.LEFT;

    private void logo() throws Exception {
        BufferedImage image;
        try (InputStream in = getClass().getResourceAsStream("/manna-logo.png")) {
            if (in == null || (image = ImageIO.read(in)) == null) throw new IOException("Logo struk tidak tersedia.");
        }
        BufferedImage black = new BufferedImage(image.getWidth(), image.getHeight(), BufferedImage.TYPE_INT_ARGB);
        for (int row = 0; row < image.getHeight(); row++) {
            for (int col = 0; col < image.getWidth(); col++) black.setRGB(col, row, image.getRGB(col, row) & 0xff000000);
        }
        ByteArrayOutputStream bytes = new ByteArrayOutputStream();
        ImageIO.write(black, "png", bytes);
        JRBasePrintImage el = new JRBasePrintImage(report.getDefaultStyleProvider());
        el.setX(LEFT + 22);
        el.setY(y);
        el.setWidth(159);
        el.setHeight((int) Math.ceil(159d * image.getHeight() / image.getWidth()));
        el.setRenderer(SimpleDataRenderer.getInstance(bytes.toByteArray()));
        el.setScaleImage(ScaleImageEnum.RETAIN_SHAPE);
        page.addElement(el);
        y += el.getHeight() + 6;
    }

    private void columns(String price, String quantity, String subtotal, boolean header) {
        float size = header ? SMALL : BODY;
        int a = text(price, LEFT, y, PRICE_WIDTH, size, Weight.SEMIBOLD, LEFT_ALIGN);
        int b = text(quantity, LEFT + PRICE_WIDTH, y, QUANTITY_WIDTH, size, header ? Weight.SEMIBOLD : Weight.MEDIUM, CENTER);
        int c = text(subtotal, LEFT + PRICE_WIDTH + QUANTITY_WIDTH, y, WIDTH - PRICE_WIDTH - QUANTITY_WIDTH,
            size, header ? Weight.SEMIBOLD : Weight.BOLD, RIGHT);
        y += Math.max(a, Math.max(b, c));
    }

    private void receiptItem(JsonNode item, boolean modern) {
        paragraph(value(item, "name"), ITEM_NAME, Weight.BOLD, LEFT_ALIGN);
        String note = value(item, "note").strip();
        if (!item.path("details").isEmpty() || !note.isEmpty()) y += 2;
        for (JsonNode detail : item.path("details")) paragraph(detail.asText(), BODY, Weight.MEDIUM, LEFT_ALIGN);
        if (!note.isEmpty()) paragraph("Catatan: " + note, BODY, Weight.MEDIUM, LEFT_ALIGN);
        y += 5;
        columns(modern ? value(item, "unitPrice") : "—", value(item, "quantity"),
            modern ? value(item, "productSubtotal") : value(item, "price").replaceFirst("^Rp[\\p{Zs}\\s]*", ""), false);
        if (!modern || item.path("additionalCharges").isEmpty()) return;
        for (JsonNode charge : item.path("additionalCharges")) {
            y += 6;
            amountRow("+ " + value(charge, "name"), value(charge, "subtotal"), SMALL, Weight.MEDIUM, Weight.SEMIBOLD, 6);
            for (String key : List.of("calculation", "note")) {
                String line = value(charge, key);
                if (!line.isEmpty()) y += text(line, LEFT + 15, y, WIDTH - 15, SMALL, Weight.MEDIUM, LEFT_ALIGN);
            }
        }
        rule(true, 6, 3);
        amountRow("Total item", value(item, "itemTotal"), BODY, Weight.BOLD, Weight.BOLD, 0);
    }

    private void workHeading(String leading, String trailing, float leftSize, float rightSize, Weight weight) {
        int rightWidth = Math.min(WIDTH / 2, (int) Math.ceil(width(trailing, weight, rightSize)) + 2);
        int left = text(leading, LEFT, y, WIDTH - rightWidth - 6, leftSize, weight, LEFT_ALIGN);
        int right = text(trailing, LEFT + WIDTH - rightWidth, y, rightWidth, rightSize, weight, RIGHT);
        y += Math.max(left, right);
    }

    private void workMeta(String label, String value, Weight weight) {
        int left = text(label, LEFT, y, 56, BODY, weight, LEFT_ALIGN);
        int right = text(value, LEFT + 62, y, WIDTH - 62, BODY, weight, RIGHT);
        y += Math.max(left, right) + 3;
    }

    private void workNote(String note) {
        y += 8;
        int top = y;
        y += text("Catatan:", LEFT + 8, y, WIDTH - 8, BODY, Weight.BOLD, LEFT_ALIGN);
        y += text(note, LEFT + 8, y, WIDTH - 8, BODY, Weight.MEDIUM, LEFT_ALIGN);
        JRBasePrintLine border = new JRBasePrintLine(report.getDefaultStyleProvider());
        border.setX(LEFT + 1);
        border.setY(top);
        border.setWidth(1); // Jasper draws a one-unit line box as a vertical stroke.
        border.setHeight(y - top);
        border.getLinePen().setLineColor(Color.BLACK);
        border.getLinePen().setLineWidth(1.5f);
        page.addElement(border);
    }

    private void workItem(JsonNode item) {
        workHeading(value(item, "name"), value(item, "quantity"), ITEM_NAME, TOTAL, Weight.BOLD);
        JsonNode details = item.path("details");
        if (!details.isEmpty()) y += 5;
        for (JsonNode detail : details) paragraph(detail.asText(), BODY, Weight.MEDIUM, LEFT_ALIGN);
        String note = value(item, "note");
        if (!note.isBlank()) workNote(note);
    }

    private void workOrder(JsonNode data) {
        workHeading(value(data, "code"), "WORK ORDER", SMALL, SMALL, Weight.SEMIBOLD);
        y += 5;
        paragraph(value(data, "customerName"), 17.25f, Weight.BOLD, LEFT_ALIGN);
        paragraph(value(data, "warning"), BODY, Weight.BOLD, CENTER);
        rule(false, 9, 5);
        workMeta("Tgl Order", value(data, "date"), Weight.MEDIUM);
        workMeta("Deadline", value(data, "deadline"), Weight.BOLD);
        workMeta("Telp", value(data, "phone"), Weight.MEDIUM);
        JsonNode items = data.path("items");
        rule(false, 2, items.isEmpty() ? 0 : 9);
        boolean first = true;
        for (JsonNode item : items) {
            if (!first) rule(true, 9, 9);
            workItem(item);
            first = false;
        }
        if (!first) rule(false, 9, 0);
    }

    private void amountRow(String label, String amount, float size, Weight labelWeight, Weight amountWeight, int indent) {
        int valueWidth = (int) Math.min(115, Math.max(66, Math.ceil(width(amount, amountWeight, size)) + 2));
        int a = text(label, LEFT + indent, y, WIDTH - valueWidth - indent - 6, size, labelWeight, LEFT_ALIGN);
        int b = text(amount, LEFT + WIDTH - valueWidth, y, valueWidth, size, amountWeight, RIGHT);
        y += Math.max(a, b);
    }

    private void receiptSummary(JsonNode data) {
        rule(true);
        for (JsonNode row : data.path("rows")) {
            boolean grand = value(row, "style").equals("grand");
            if (grand) y += 4;
            Weight weight = grand ? Weight.BOLD : Weight.MEDIUM;
            amountRow(value(row, "label"), value(row, "value"), grand ? TOTAL : BODY, weight, weight, 0);
            y += grand ? 5 : 2;
        }
        for (JsonNode message : data.path("messages")) paragraph(message.asText(), BODY, Weight.MEDIUM, LEFT_ALIGN);
        rule(false);
        if (data.path("sequence").isNumber()) paragraph("Pembayaran ke: " + value(data, "sequence"), BODY, Weight.MEDIUM, LEFT_ALIGN);
        int status = text(value(data, "status"), LEFT, y, 104, TOTAL, Weight.BOLD, LEFT_ALIGN);
        int cashier = text("Cashier: " + value(data, "cashier"), LEFT + 108, y, WIDTH - 108, BODY, Weight.MEDIUM, RIGHT);
        y += Math.max(status, cashier) + 4;
        paragraph(value(data, "reference"), SMALL, Weight.MEDIUM, LEFT_ALIGN);
        y += 7;
        paragraph(value(data, "footer"), SMALL, Weight.MEDIUM, CENTER);
        y += 6;
        paragraph(value(data, "slogan"), SMALL, Weight.BOLD, CENTER);
    }

    public JasperPrint render(JsonNode data) throws Exception {
        if (data.path("schemaVersion").asInt() != 1) throw new IOException("Versi dokumen tidak didukung");
        if (!List.of("invoice", "payment", "work-order").contains(value(data, "kind"))) throw new IOException("Jenis dokumen tidak didukung");
        boolean work = value(data, "kind").equals("work-order");
        boolean modern = data.path("receiptLayout").asInt() == 2;
        report.setName(value(data, "code") + (work ? "-WO" : "-Nota"));
        if (work) {
            workOrder(data);
        } else {
            logo();
            paragraph(value(data, "shopName"), ITEM_NAME, Weight.BOLD, CENTER);
            y += 2;
            paragraph(value(data, "shopAddress"), SMALL, Weight.MEDIUM, CENTER);
            paragraph(value(data, "warning"), BODY, Weight.BOLD, CENTER);
            rule(false);
            meta("Nota", value(data, "code"), false);
            meta("Tanggal", value(data, "date"), false);
            meta("Telp", value(data, "phone"), false);
            meta("Customer", value(data, "customerName"), false);
            rule(false);
            if (!data.path("items").isEmpty()) {
                columns("HARGA", "JUMLAH", "SUBTOTAL", true);
                rule(false, 3, 6);
            }
            boolean first = true;
            for (JsonNode item : data.path("items")) {
                if (!first) y += 12;
                receiptItem(item, modern);
                first = false;
            }
            receiptSummary(data);
        }
        if (y > MAX_HEIGHT) throw new IOException("Dokumen melebihi panjang yang didukung. Hubungi Owner.");
        report.setPageHeight(y + 11);
        return report;
    }
}
