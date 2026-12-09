package id.manna.print;

import com.fasterxml.jackson.databind.node.ObjectNode;
import java.awt.image.BufferedImage;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import org.junit.jupiter.api.Test;

import static id.manna.print.DiagnosticPrint.Kind.*;
import static id.manna.print.EscPosEncoder.Style.*;
import static org.junit.jupiter.api.Assertions.*;

class NativeDocumentRendererTest {
    private static final EscPosProfile PROFILE = EscPosProfile.J82BT_TEST;

    private static PrinterSettings settings(EscPosProfile profile, boolean cut) {
        return new PrinterSettings(1, "Fixture", PrinterSettings.Engine.NATIVE, EscPosProfile.Font.A, 80, cut, profile);
    }

    private static EscPosEncoder.PreviewLine row(NativeDocumentRenderer.Document document, String prefix) {
        return document.lines().stream().filter(line -> line.text().startsWith(prefix)).findFirst().orElseThrow();
    }

    private static void samePixels(BufferedImage expected, BufferedImage rendered) {
        assertNotNull(expected);
        assertEquals(expected.getWidth(), rendered.getWidth());
        assertEquals(expected.getHeight(), rendered.getHeight());
        int width = expected.getWidth(), height = expected.getHeight();
        assertArrayEquals(expected.getRGB(0, 0, width, height, null, 0, width),
            rendered.getRGB(0, 0, width, height, null, 0, width));
    }

    @Test void honorsFontBWidthInNativeTextAndGrandTotalBaseline() throws Exception {
        var profile = new EscPosProfile(536, 13, 16, 12, 9, EscPosProfile.CodePage.PC437);
        var settings = new PrinterSettings(1, "Fixture", PrinterSettings.Engine.NATIVE, EscPosProfile.Font.B, 80, true, profile);
        var data = NativeDocumentFixtures.data(RECEIPT);
        var document = NativeDocumentRenderer.render(data, settings);
        assertEquals(EscPosProfile.Font.B, document.font());
        assertEquals(profile.columns(EscPosProfile.Font.B, 1), row(document, "Bayar").text().length());
        assertEquals(profile.columns(EscPosProfile.Font.B, 1), row(document, "-----").text().length());
        var grand = data.path("rows").get(0);
        var expected = HybridBitmapText.load().total(profile, EscPosProfile.Font.B, 3,
            grand.path("label").asText(), grand.path("value").asText());
        samePixels(expected.bitmap(), document.rasters().get(1).image());
        var rendered = java.util.HexFormat.of().formatHex(document.data());
        assertTrue(rendered.contains("1b4d011b4500"), "Reset returns to Font B normal");
        assertTrue(rendered.endsWith("1d5601"), "Cutter follows the configured choice");
    }

    @Test void receiptMatchesOptionCAndUsesTheApprovedHeaderAndSelectiveBold() throws Exception {
        var data = NativeDocumentFixtures.data(RECEIPT);
        var before = data.deepCopy();
        var settings = settings(PROFILE, true);
        var document = NativeDocumentRenderer.render(data, settings);
        var lines = document.lines();
        var optionC = GrandTotalDiagnostic.build(settings).samples().stream().filter(sample -> sample.letter() == 'C').findFirst().orElseThrow();
        assertEquals(List.of("Manna Print", "Jl. Mangga Golek, Labuan Bajo", "WA: 0822 4729 9578"),
            lines.subList(0, 3).stream().map(line -> line.text().strip()).toList());
        assertEquals(1, lines.stream().filter(line -> line.text().strip().equals("Manna Print")).count());
        assertEquals(BOLD, lines.get(0).style());
        for (int index = 0; index < 3; index++) {
            String text = lines.get(index).text();
            assertEquals((PROFILE.columns(EscPosProfile.Font.A, 1) - text.strip().length()) / 2,
                text.length() - text.stripLeading().length());
        }
        assertEquals(NORMAL, lines.get(1).style());
        assertEquals(NORMAL, lines.get(2).style());
        assertEquals("Tanggal  : 8 Des 2026, 17:12", row(document, "Tanggal").text());
        assertEquals("Customer : Bajo Creative", row(document, "Customer").text());
        assertEquals(BOLD, row(document, "HARGA").style());
        assertEquals(BOLD, row(document, "Print A3+ AP260").style());
        var price = row(document, "18.000");
        assertFalse(price.boldAt(0));
        assertFalse(price.boldAt(price.text().indexOf("48 lbr")));
        assertTrue(price.boldAt(price.text().indexOf("864.000")));
        for (var charge : List.of(List.of("+ Mata Ayam", "6.000"), List.of("+ Seaming Lem", "20.000"))) {
            var chargeLine = row(document, charge.get(0));
            assertEquals(NORMAL, chargeLine.style());
            assertTrue(chargeLine.text().endsWith(charge.get(1)));
            assertEquals(PROFILE.columns(EscPosProfile.Font.A, 1), chargeLine.text().length());
        }
        assertTrue(row(document, "500").text().endsWith("12 titik"));
        assertTrue(row(document, "2.500").text().endsWith("8 m"));
        assertFalse(lines.stream().anyMatch(line -> line.text().contains("Total item") || line.text().contains("386.000")));
        assertEquals("386.000", data.path("items").get(1).path("itemTotal").asText());
        var dividers = lines.stream().map(EscPosEncoder.PreviewLine::text).filter(text -> text.matches("[- ]+")).toList();
        assertEquals(5, dividers.size());
        assertTrue(dividers.stream().allMatch(rule -> rule.equals("-".repeat(PROFILE.columns(EscPosProfile.Font.A, 1)))));
        assertEquals(NORMAL, row(document, "Bayar").style());
        assertFalse(lines.stream().anyMatch(line -> line.text().equals("Lunas")));
        assertEquals(3, document.rasters().size());
        samePixels(DiagnosticPrint.logo(PROFILE), document.rasters().get(0).image());
        samePixels(optionC.line().bitmap(), document.rasters().get(1).image());
        samePixels(HybridBitmapText.load().leftAligned(PROFILE, "Lunas"), document.rasters().get(2).image());
        assertEquals(EscPosEncoder.Align.LEFT, document.rasters().get(2).alignment());
        assertEquals(row(document, "Bayar").text(), lines.get(document.rasters().get(1).beforeLine()).text());
        assertEquals(List.of(16, 16, 12), document.feeds().stream().map(EscPosEncoder.PreviewFeed::dots).toList());
        assertEquals(lines.indexOf(row(document, "FL 280 Glossy")), document.feeds().get(0).beforeLine());
        assertEquals(document.rasters().get(2).beforeLine(), document.feeds().get(1).beforeLine());
        assertTrue(lines.get(document.feeds().get(1).beforeLine()).text().stripLeading().startsWith("Harap bawa"));
        assertTrue(lines.get(document.feeds().get(2).beforeLine()).text().stripLeading().startsWith("Print apa"));
        assertEquals(before, data);
        verifyCommands(document, List.of(16, 16, 12, 16, 12), 1);
    }

    @Test void preservesLongMetadataAndCurrencyAtCalibratedWidths() throws Exception {
        var data = (ObjectNode) NativeDocumentFixtures.data(LARGE_RECEIPT);
        data.put("customerName", "PT Contoh Percetakan Nusantara Unit Produksi Cabang Labuan Bajo");
        var profile = new EscPosProfile(536, 16, 16, 12, 9, EscPosProfile.CodePage.PC437);
        var settings = settings(profile, false);
        var renderer = HybridBitmapText.load();
        var grand = (ObjectNode) data.path("rows").get(0);
        for (long amount : new long[]{125_000, 1_250_000, 12_500_000, 125_000_000, 1_250_000_000}) {
            String nominal = HybridBitmapText.rupiah(amount);
            grand.put("value", nominal);
            var document = NativeDocumentRenderer.render(data, settings);
            var image = document.rasters().get(1).image();
            var expected = renderer.total(profile, 3, "Grand Total", nominal);
            samePixels(expected.bitmap(), image);
            assertEquals(0, image.getWidth() % 8);
            assertTrue(image.getWidth() <= profile.contentDots());
            assertTrue(expected.amountInk().x + expected.amountInk().width <= image.getWidth());
            assertTrue(expected.labelInk().x < expected.amountInk().x || expected.layout() == HybridBitmapText.Layout.TWO_LINES);
            var text = document.lines().stream().map(EscPosEncoder.PreviewLine::text).toList();
            int first = text.indexOf(row(document, "Customer").text());
            assertTrue(text.get(first + 1).startsWith(" ".repeat("Customer : ".length())));
            var continuation = text.subList(first, text.subList(first, text.size()).indexOf("-".repeat(profile.columns(EscPosProfile.Font.A, 1))) + first);
            assertEquals(data.path("customerName").asText(), String.join(" ", continuation.stream()
                .map(line -> line.substring("Customer : ".length()).strip()).toList()));
            verifyCommands(document, List.of(16, 12, 16, 12), 0);
        }
        var tight = new EscPosProfile(312, 12, 12, 12, 9, EscPosProfile.CodePage.PC850);
        assertEquals(HybridBitmapText.Layout.TWO_LINES,
            renderer.total(tight, 3, "Grand Total", "Rp1.250.000.000").layout());
        String extreme = "Rp1.250.000.000.000.000.000";
        grand.put("value", extreme);
        var document = NativeDocumentRenderer.render(data, settings(tight, false));
        assertEquals(2, document.rasters().size());
        var lines = document.lines();
        int totalIndex = lines.indexOf(row(document, "Grand Total"));
        int paymentIndex = lines.indexOf(row(document, "Bayar"));
        assertEquals(extreme, String.join("", lines.subList(totalIndex + 1, paymentIndex).stream()
            .map(line -> line.text().strip()).toList()));
        verifyCommands(document, List.of(16, 12, 16, 12), 0);
    }

    @Test void keepsLongChargesAndProductionNotesTogetherBeforeTheProductFeed() throws Exception {
        var data = (ObjectNode) NativeDocumentFixtures.data(RECEIPT);
        var items = (com.fasterxml.jackson.databind.node.ArrayNode) data.path("items");
        var withCharges = (ObjectNode) items.remove(1);
        items.insert(0, withCharges);
        withCharges.put("name", "Nama proyek sangat panjang untuk contoh cetak spanduk dan pon tambahan");
        withCharges.put("note", "Jangan lipat." + " Lindungi hasil cetak dari goresan.".repeat(2) + " Sisakan tepi.");
        var charge = (ObjectNode) withCharges.path("additionalCharges").get(1);
        charge.put("name", "Seaming Lem dengan nama finishing panjang dan catatan pengeringan");
        var document = NativeDocumentRenderer.render(data, settings(PROFILE, false));
        var lines = document.lines();
        int nextItem = lines.indexOf(row(document, "Print A3+ AP260"));
        assertEquals(new EscPosEncoder.PreviewFeed(nextItem, 16), document.feeds().get(0));
        assertEquals("2.500 x 8 m", lines.get(nextItem - 1).text());
        assertTrue(lines.subList(0, nextItem).stream().anyMatch(line -> line.text().contains("Sisakan tepi.")));
        assertTrue(lines.get(nextItem - 2).text().endsWith("20.000"));
        assertEquals(PROFILE.columns(EscPosProfile.Font.A, 1), lines.get(nextItem - 2).text().length());
        assertTrue(row(document, "+ Seaming Lem dengan").text().startsWith("+ "));
        verifyCommands(document, List.of(16, 16, 12, 16, 12), 0);
    }

    @Test void rendersHistoricalDpStatusInApprovedBitmapAndKeepsCancellationNative() throws Exception {
        var data = (ObjectNode) NativeDocumentFixtures.data(PAYMENT_DP);
        var before = data.deepCopy();
        var settings = settings(PROFILE, false);
        var document = NativeDocumentRenderer.render(data, settings);
        var status = document.rasters().get(2);
        samePixels(HybridBitmapText.load().leftAligned(PROFILE, "Belum Lunas"), status.image());
        assertEquals(EscPosEncoder.Align.LEFT, status.alignment());
        assertTrue(document.lines().get(status.beforeLine()).text().startsWith("BUKTI PEMBAYARAN"));
        assertTrue(row(document, "Bayar").text().endsWith("Rp500.000"));
        assertTrue(row(document, "Sisa saat transaksi").text().endsWith("Rp750.000"));
        assertEquals(before, data);
        verifyCommands(document, List.of(16, 16, 12, 16, 12), 0);
        data.put("status", "Dibatalkan");
        document = NativeDocumentRenderer.render(data, settings);
        assertEquals(2, document.rasters().size());
        assertEquals(BOLD, row(document, "Dibatalkan").style());
    }

    @Test void workOrderPreservesProductionDetailsWithWrappedCustomerAndNotes() throws Exception {
        var settings = settings(PROFILE, false);
        var shortOrder = NativeDocumentRenderer.render(NativeDocumentFixtures.data(WORK_ORDER), settings);
        var data = (ObjectNode) NativeDocumentFixtures.data(LONG_WORK_ORDER);
        data.putArray("rows").addObject().put("label", "Grand Total").put("value", "Rp999.999");
        ((ObjectNode) data.path("items").get(0)).put("unitPrice", "Rp999.999");
        var before = data.deepCopy();
        var document = NativeDocumentRenderer.render(data, settings);
        assertEquals(1, document.rasters().size());
        var bitmap = document.rasters().get(0);
        assertEquals(1, bitmap.beforeLine());
        assertEquals(EscPosEncoder.Align.LEFT, bitmap.alignment());
        assertTrue(bitmap.image().getHeight() > shortOrder.rasters().get(0).image().getHeight());
        samePixels(HybridBitmapText.load().leftAligned(PROFILE, data.path("customerName").asText()), bitmap.image());
        assertTrue(document.feeds().isEmpty());
        var heading = row(document, "UJI-SPK-001");
        assertFalse(heading.boldAt(0));
        assertTrue(heading.boldAt(heading.text().indexOf("WORK ORDER")));
        assertEquals("Tgl Order : 8 Des 2026, 17:12", row(document, "Tgl Order").text());
        assertEquals("Deadline  : Lihat per item", row(document, "Deadline  ").text());
        assertEquals(BOLD, row(document, "Deadline  ").style());
        assertEquals(NORMAL, row(document, "Telp").style());
        assertEquals(BOLD, row(document, "Print A3+ AP260").style());
        assertTrue(row(document, "Print A3+ AP260").text().endsWith("50 lbr"));
        assertTrue(row(document, "Sticker A3+ White Matte").text().endsWith("5 lbr"));
        assertEquals(NORMAL, row(document, "+ Mata Ayam").style());
        assertTrue(row(document, "+ Mata Ayam").text().contains("12 titik"));
        assertEquals("Deadline: 9 Des 2026, 10:00", row(document, "Deadline: 9 Des 2026, 10:00").text());
        assertEquals(2, document.lines().stream().filter(line -> line.text().equals("Deadline: 9 Des 2026, 14:00")).count());
        assertEquals("Total objek: 260 pcs", row(document, "Total objek").text());
        assertEquals("Roll placement: 320 cm", row(document, "Roll placement").text());
        assertEquals(BOLD, row(document, "│ Catatan:").style());
        assertEquals(NORMAL, row(document, "│ Jangan potong").style());
        assertEquals(NORMAL, row(document, "│ Simpan lembar").style());
        var noteLines = document.lines().stream().map(EscPosEncoder.PreviewLine::text)
            .filter(text -> text.startsWith("│ ") && !text.equals("│ Catatan:"))
            .map(text -> text.substring(2)).toList();
        assertEquals(data.path("items").get(0).path("note").asText().replace('\n', ' '), String.join(" ", noteLines));
        assertFalse(document.lines().stream().anyMatch(line -> line.text().matches(".*(Rp|Grand Total|SUBTOTAL|Pembayaran ke:).*")));
        assertEquals(before, data);
        verifyCommands(document, List.of(6), 0);
    }

    @Test void refusesUnsupportedContentBeforeAnySubmissionAndIgnoresTextControlBytes() throws Exception {
        var settings = settings(PROFILE, false);
        var data = (ObjectNode) NativeDocumentFixtures.data(WORK_ORDER);
        data.put("customerName", "Bajo\u001b Creative");
        ((ObjectNode) data.path("items").get(0)).put("note", "Awal\u001dV\u0001 akhir\n\nBaris terakhir.");
        var document = NativeDocumentRenderer.render(data, settings);
        assertEquals("│ Awal V  akhir", row(document, "│ Awal").text());
        assertTrue(document.lines().stream().anyMatch(line -> line.text().equals("│ ")));
        verifyCommands(document, List.of(6), 0);
        data.put("customerName", "Emoji \uD83D\uDE00");
        assertThrows(IllegalArgumentException.class, () -> NativeDocumentRenderer.render(data, settings));
        data.put("kind", "unknown");
        assertThrows(java.io.IOException.class, () -> NativeDocumentRenderer.render(data, settings));
    }

    private static int unsigned(byte[] bytes, int index) { return Byte.toUnsignedInt(bytes[index]); }

    private static void verifyCommands(NativeDocumentRenderer.Document document, List<Integer> expectedFeeds, int expectedCuts) {
        byte[] stream = document.data();
        int offset = 0, cuts = 0, rasterIndex = 0, emphasis = 0;
        var feeds = new ArrayList<Integer>();
        assertArrayEquals(new byte[]{0x1b, '@'}, Arrays.copyOf(stream, 2));
        while (offset < stream.length) {
            int first = unsigned(stream, offset++);
            if (first == 0x1b) {
                int command = unsigned(stream, offset++);
                switch (command) {
                    case '@', '2' -> { }
                    case 'M' -> assertEquals(0, unsigned(stream, offset++), "Font A only");
                    case 'E' -> {
                        emphasis = unsigned(stream, offset++);
                        assertTrue(emphasis <= 1);
                    }
                    case 't', 'a', 'd' -> offset++;
                    case 'J' -> feeds.add(unsigned(stream, offset++));
                    default -> fail("Unexpected ESC command " + command);
                }
            } else if (first == 0x1d) {
                int command = unsigned(stream, offset++);
                switch (command) {
                    case 'L', 'W' -> offset += 2;
                    case '!' -> assertEquals(0, unsigned(stream, offset++), "No double-size mode");
                    case 'V' -> { assertEquals(1, unsigned(stream, offset++)); cuts++; }
                    case 'v' -> {
                        assertEquals(0, emphasis, "Native emphasis reset before raster");
                        assertEquals('0', unsigned(stream, offset++));
                        assertEquals(0, unsigned(stream, offset++), "Raster at 1:1 scale");
                        int stride = unsigned(stream, offset) + 256 * unsigned(stream, offset + 1);
                        int height = unsigned(stream, offset + 2) + 256 * unsigned(stream, offset + 3);
                        var raster = document.rasters().get(rasterIndex++);
                        assertEquals((raster.image().getWidth() + 7) / 8, stride);
                        assertEquals(raster.image().getHeight(), height);
                        assertTrue(stride * 8 <= document.profile().contentDots());
                        offset += 4 + stride * height;
                        byte[] reset = raster.feedDots() > 0
                            ? new byte[]{0x1b, 'a', 0, 0x1b, 'J', (byte) raster.feedDots(), 0x1b, '2'}
                            : new byte[]{0x1b, 'a', 0, 0x1b, '2'};
                        assertArrayEquals(reset, Arrays.copyOfRange(stream, offset, offset + reset.length));
                    }
                    default -> fail("Unexpected GS command " + command);
                }
            } else assertTrue(first == '\n' || first >= 32 && first != 127, "Only safe encoded text outside commands");
        }
        assertEquals(document.rasters().size(), rasterIndex);
        assertEquals(expectedCuts, cuts);
        assertEquals(expectedFeeds, feeds);
    }
}
