package id.manna.print;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import java.awt.Color;
import java.awt.datatransfer.Clipboard;
import java.awt.datatransfer.DataFlavor;
import java.awt.datatransfer.UnsupportedFlavorException;
import java.awt.image.BufferedImage;
import java.util.Comparator;
import java.util.List;
import org.junit.jupiter.api.Test;

import static id.manna.print.DiagnosticPrint.Kind.*;
import static org.junit.jupiter.api.Assertions.*;

class DigitalReceiptRendererTest {
    private static final long LIMIT = 64L * 1024 * 1024;

    @Test void bundledWeightsAndMeasuredLayoutDriveTheFullDigitalImage() throws Exception {
        var data = NativeDocumentFixtures.data(PAYMENT_DP);
        var original = data.deepCopy();
        var layout = DigitalReceiptRenderer.layout(data);
        var lines = layout.lines();
        assertEquals("IBMPlexSans", find(layout, "Catatan: Cetak sesuai file final.").font().getPSName());
        assertEquals("IBMPlexSans-SmBld", find(layout, "864.000").font().getPSName());
        assertEquals("IBMPlexSans-Bold", find(layout, "Belum Lunas").font().getPSName());
        assertEquals(20f, find(layout, "Grand Total").font().getSize2D());
        assertEquals(20f, find(layout, "Belum Lunas").font().getSize2D());
        assertEquals(4, lines.stream().filter(line -> line.text().equals(":")).count());
        assertEquals(1, lines.stream().filter(line -> line.text().equals("Manna Print")).count());
        assertTrue(lines.stream().filter(line -> line.text().equals(":")).map(DigitalReceiptRenderer.TextLine::x).distinct().count() == 1);
        assertEquals(20f, find(layout, "+ Mata Ayam").x(), .4f);
        assertEquals(20f, find(layout, "500 × 12 titik").x(), .4f);
        assertTrue(lines.stream().noneMatch(line -> line.text().contains("Total item")));
        var price = find(layout, "180.000");
        var quantity = find(layout, "2 lbr");
        var subtotal = find(layout, "360.000");
        assertEquals(price.baseline(), quantity.baseline(), .5f);
        assertEquals(price.baseline(), subtotal.baseline(), .5f);
        assertTrue(price.ink().getMaxX() < quantity.ink().getMinX() && quantity.ink().getMaxX() < subtotal.ink().getMinX());
        for (String currency : List.of("864.000", "360.000", "6.000", "20.000", "Rp1.250.000", "Rp500.000", "Rp750.000")) {
            assertTrue(find(layout, currency).ink().getMaxX() > 357, currency);
        }
        var export = layout.image(3, LIMIT);
        assertEquals(1140, export.getWidth());
        assertEquals(layout.height() * 3, export.getHeight());
        assertFalse(export.getColorModel().hasAlpha());
        assertEquals(Color.WHITE.getRGB(), export.getRGB(0, 0));
        assertInkFitsWithoutOverlap(layout);
        assertEquals(original, data);
    }

    @Test void wrapsLongMetadataNotesAndGrandTotalsWithoutLosingAnyDigits() throws Exception {
        var data = (ObjectNode) NativeDocumentFixtures.data(RECEIPT);
        String code = "INV-" + "123456789".repeat(11);
        data.put("code", code);
        data.put("customerName", "Budi dan rekan produksi. ".repeat(9) + "PT Manna");
        ((ObjectNode) data.path("items").get(0)).put("note", "Bagian depan\nCatatan bagian belakang\nSelesai.");
        var total = (ObjectNode) data.path("rows").get(0);
        String large = "Rp 987.654.321.098.765.432.109.876";
        total.put("value", large);
        var layout = DigitalReceiptRenderer.layout(data);
        var codeLines = layout.lines().stream().filter(line -> line.text().startsWith("INV-")
            || line.font().getSize2D() == 12 && line.font().getPSName().endsWith("SmBld") && line.text().matches("[0-9]{6,}")).toList();
        assertTrue(codeLines.size() > 1);
        assertEquals(code, String.join("", codeLines.stream().map(DigitalReceiptRenderer.TextLine::text).toList()));
        assertTrue(codeLines.stream().map(DigitalReceiptRenderer.TextLine::x).distinct().count() == 1);
        find(layout, "Catatan bagian belakang");
        find(layout, "Selesai.");
        var grand = find(layout, "Grand Total");
        var digits = layout.lines().stream().filter(line -> line.baseline() > grand.baseline()
            && line.font().getSize2D() == 20 && !line.text().equals("Lunas")).toList();
        assertEquals(large.replaceAll("\\s", ""), String.join("", digits.stream()
            .map(line -> line.text().replaceAll("\\s", "")).toList()));
        assertInkFitsWithoutOverlap(layout);
    }

    @Test void imageIncludesEveryItemAndTheTaglineAtSizesUpToFifty() throws Exception {
        for (int count : new int[]{1, 5, 10, 30, 50}) {
            var data = longReceipt(count);
            var layout = DigitalReceiptRenderer.layout(data);
            assertEquals(count, layout.lines().stream().filter(line -> line.text().startsWith("Produk Uji ")).count());
            assertEquals("Print apa saja, di Manna aja!", layout.lines().get(layout.lines().size() - 1).text());
            assertInkFitsWithoutOverlap(layout);
            var image = layout.image(3, LIMIT);
            assertEquals(1140, image.getWidth());
            assertEquals(layout.height() * 3, image.getHeight());
            var last = layout.lines().get(layout.lines().size() - 1).ink();
            boolean ink = false;
            for (int y = (int) (last.getMinY() * 3); y < (int) (last.getMaxY() * 3) && !ink; y++)
                for (int x = (int) (last.getMinX() * 3); x < (int) (last.getMaxX() * 3) && !ink; x++)
                    ink = image.getRGB(x, y) != Color.WHITE.getRGB();
            assertTrue(ink, "Tagline ink in the exported pixels");
        }
    }

    @Test void boundsImageAllocationAndKeepsLowerResolutionASeparateChoice() throws Exception {
        var layout = DigitalReceiptRenderer.layout(longReceipt(50));
        long twoTimes = DigitalReceiptRenderer.imageBytes(layout.height(), 2);
        assertEquals(2, layout.exportScale(twoTimes));
        assertThrows(java.io.IOException.class, () -> layout.image(3, twoTimes));
        assertEquals(760, layout.image(2, twoTimes).getWidth());
        assertEquals(0, layout.exportScale(0));
        assertThrows(java.io.IOException.class, () -> layout.image(0, LIMIT));
        var workOrder = NativeDocumentFixtures.data(WORK_ORDER);
        assertFalse(DigitalReceiptRenderer.supports(workOrder));
        assertThrows(java.io.IOException.class, () -> DigitalReceiptRenderer.layout(workOrder));
    }

    @Test void clipboardTransferOffersAnImageAndDoesNotClearAClipboardThatRefusesTheWrite() throws Exception {
        var image = new BufferedImage(9, 10, BufferedImage.TYPE_INT_RGB);
        var clipboard = new Clipboard("receipt");
        ClipboardImage.copy(clipboard, image);
        assertSame(image, clipboard.getData(DataFlavor.imageFlavor));
        assertFalse(clipboard.isDataFlavorAvailable(DataFlavor.stringFlavor));
        var item = new ClipboardImage(image);
        assertThrows(UnsupportedFlavorException.class, () -> item.getTransferData(DataFlavor.stringFlavor));
        var busy = new Clipboard("busy") {
            @Override public synchronized void setContents(java.awt.datatransfer.Transferable data,
                                        java.awt.datatransfer.ClipboardOwner owner) {
                throw new IllegalStateException("Busy fixture");
            }
        };
        assertThrows(IllegalStateException.class, () -> ClipboardImage.copy(busy, image));
    }

    private static JsonNode longReceipt(int count) throws Exception {
        return DigitalReceiptUiSmoke.longReceipt(NativeDocumentFixtures.data(RECEIPT), count);
    }

    private static DigitalReceiptRenderer.TextLine find(DigitalReceiptRenderer.Layout layout, String text) {
        return layout.lines().stream().filter(line -> line.text().replace('\u00a0', ' ').equals(text)).findFirst()
            .orElseThrow(() -> new AssertionError("Missing text " + text));
    }

    private static void assertInkFitsWithoutOverlap(DigitalReceiptRenderer.Layout layout) {
        var boxes = layout.lines().stream().map(DigitalReceiptRenderer.TextLine::ink)
            .sorted(Comparator.comparingDouble(java.awt.geom.Rectangle2D::getMinY)).toList();
        for (int index = 0; index < boxes.size(); index++) {
            var box = boxes.get(index);
            assertTrue(box.getMinX() >= 19.9 && box.getMaxX() <= 360.1, box.toString());
            assertTrue(box.getMinY() > 20 && box.getMaxY() < layout.height() - 19.9, box.toString());
            for (int other = index + 1; other < boxes.size() && boxes.get(other).getMinY() < box.getMaxY(); other++) {
                assertFalse(box.intersects(boxes.get(other)), box + " intersects " + boxes.get(other));
            }
        }
    }
}
