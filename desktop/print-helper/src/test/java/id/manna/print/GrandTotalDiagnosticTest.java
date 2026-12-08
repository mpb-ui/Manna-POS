package id.manna.print;

import java.awt.Rectangle;
import java.awt.image.BufferedImage;
import java.io.ByteArrayOutputStream;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

import static org.junit.jupiter.api.Assertions.*;

class GrandTotalDiagnosticTest {
    @TempDir Path temp;

    @Test void matchesReferencePitchAndIncreasesActualMonochromeInkHeightAtEachPointSize() throws Exception {
        var render = GrandTotalRaster.load();
        assertEquals("Roboto Mono Bold", render.fontName());
        assertEquals(20, GrandTotalRaster.pointToDots(render.referencePoints()), .05);
        assertEquals(5.6389, GrandTotalRaster.pointToDots(2), .0001);
        assertEquals(8.4583, GrandTotalRaster.pointToDots(3), .0001);
        assertEquals(11.2778, GrandTotalRaster.pointToDots(4), .0001);
        int lastInk = render.render(EscPosProfile.J82BT_TEST, 0, GrandTotalDiagnostic.AMOUNT).glyphHeightDots();
        for (int offset : new int[]{2, 3, 4}) {
            var line = render.render(EscPosProfile.J82BT_TEST, offset, GrandTotalDiagnostic.AMOUNT);
            assertEquals(render.referencePoints() + offset, line.points());
            assertEquals(GrandTotalRaster.Layout.SINGLE_LINE, line.layout());
            assertEquals(1, line.bitmap().getColorModel().getPixelSize());
            assertEquals(576, line.bitmap().getWidth());
            assertEquals(line.glyphHeightDots(), actualInk(line.bitmap()).height);
            assertEquals(line.glyphHeightDots() + 2, line.bitmap().getHeight());
            assertTrue(line.glyphHeightDots() > lastInk, "Offset " + offset + " must increase rendered ink");
            lastInk = line.glyphHeightDots();
        }
    }

    @Test void alignsLargeNominalsWithinTheCalibratedMarginsAndUsesExplicitFallbacks() throws Exception {
        var render = GrandTotalRaster.load();
        var profile = new EscPosProfile(509, 13, 19, 12, 9, EscPosProfile.CodePage.PC850);
        long[] amounts = {284_000, 12_500_000, 125_000_000, 1_250_000_000};
        assertEquals(List.of("Rp284.000", "Rp12.500.000", "Rp125.000.000", "Rp1.250.000.000"),
            Arrays.stream(amounts).mapToObj(GrandTotalRaster::rupiah).toList());
        for (long amount : amounts) {
            for (int offset : new int[]{2, 3, 4}) {
                var whole = render.render(EscPosProfile.J82BT_TEST, offset, amount);
                assertEquals(GrandTotalRaster.Layout.SINGLE_LINE, whole.layout());
                var line = render.render(profile, offset, amount);
                assertNotNull(line.bitmap());
                assertEquals(472, line.bitmap().getWidth());
                assertTrue(profile.leftMarginDots() + line.bitmap().getWidth() <= profile.printableDots() - profile.rightMarginDots());
                assertEquals(0, line.bitmap().getWidth() % 8);
                assertEquals(1, line.labelInk().x);
                assertEquals(profile.columns(EscPosProfile.Font.A, 1) * profile.fontADots() - 1,
                    line.amountInk().x + line.amountInk().width);
                assertFalse(line.labelInk().intersects(line.amountInk()));
                assertEquals(line.labelInk().union(line.amountInk()), actualInk(line.bitmap()));
                assertTrue(actualInk(line.bitmap()).y > 0);
                assertTrue(actualInk(line.bitmap()).getMaxY() < line.bitmap().getHeight());
                assertSameInk(whole, line);
            }
        }

        var narrow = new EscPosProfile(311, 8, 6, 12, 9, EscPosProfile.CodePage.PC850);
        var split = render.render(narrow, 4, 1_250_000_000);
        assertEquals(GrandTotalRaster.Layout.TWO_LINES, split.layout());
        assertTrue(split.labelInk().getMaxY() < split.amountInk().y);
        assertSameInk(render.render(EscPosProfile.J82BT_TEST, 4, 1_250_000_000), split);
        var extreme = new EscPosProfile(200, 0, 0, 8, 8, EscPosProfile.CodePage.PC437);
        var nativeLine = render.render(extreme, 4, 1_250_000_000);
        assertEquals(GrandTotalRaster.Layout.NATIVE_BOLD, nativeLine.layout());
        assertNull(nativeLine.bitmap());
        assertTrue(GrandTotalDiagnostic.build(settings(extreme, false)).page().lines().stream()
            .anyMatch(line -> line.contains("Fallback - Native A Bold")));
    }

    @Test void sendsNativeFontAAndTheSameThreePreviewBitmapsInOneJobWithOneOptionalCut() throws Exception {
        var profile = new EscPosProfile(576, 7, 9, 12, 9, EscPosProfile.CodePage.PC850);
        var test = GrandTotalDiagnostic.build(settings(profile, true));
        var job = read(test.page().data());
        assertEquals(List.of(profile.leftMarginDots(), profile.contentDots()), job.margins());
        assertEquals(4, job.rasters().size());
        assertEquals(1, job.cutCount());
        assertEquals(0, read(GrandTotalDiagnostic.build(settings(profile, false)).page().data()).cutCount());
        assertEquals(4, job.lines().stream().filter(line -> line.text().startsWith("Subtotal") && line.text().endsWith("Rp1.250.000")).count());
        assertEquals(4, job.lines().stream().filter(line -> line.text().startsWith("Bayar") && line.text().endsWith("Rp1.250.000")).count());
        assertEquals(1, job.lines().stream().filter(line -> line.text().startsWith("Grand Total") && line.text().endsWith("Rp1.250.000") && line.bold()).count());
        assertTrue(job.lines().stream().allMatch(line -> line.font() == 0 && line.size() == 0));
        assertTrue(job.lines().stream().filter(line -> line.text().startsWith("Bayar")).noneMatch(NativeLine::bold));
        assertPayload(test.page().logo(), job.rasters().get(0));
        for (int i = 0; i < test.samples().size(); i++) {
            var sample = test.samples().get(i);
            assertPayload(sample.line().bitmap(), job.rasters().get(i + 1));
            int end = job.rasters().get(i + 1).next();
            assertArrayEquals(new byte[]{27, 'M', 0, 27, 'E', 0, 29, '!', 0},
                Arrays.copyOfRange(test.page().data(), end, end + 9));
            assertTrue(test.lines().get(sample.beforeLine()).text().startsWith("Bayar"));
        }
    }

    @Test void keepsTheCalibrationDefaultAndReadsExistingSettingsWithoutWritingDuringEitherPreview() throws Exception {
        Path path = temp.resolve("printer-settings.json");
        String oldSettings = """
            {
              "schemaVersion" : 1,
              "printerName" : "Printer Kasir",
              "printingEngine" : "NATIVE",
              "nativeFont" : "B",
              "paperWidthMm" : 80,
              "autoCutter" : true,
              "profile" : { "printableDots" : 560, "leftMarginDots" : 8, "rightMarginDots" : 12,
                "fontADots" : 12, "fontBDots" : 9, "codePage" : "PC850" }
            }
            """;
        Files.writeString(path, oldSettings);
        var store = new LocalPrinterSettings(path);
        var loaded = store.load();
        assertEquals("", loaded.warning());
        assertEquals(new EscPosProfile(560, 8, 12, 12, 9, EscPosProfile.CodePage.PC850), loaded.settings().profile());
        assertEquals(EscPosProfile.Font.B, loaded.settings().nativeFont());
        assertTrue(loaded.settings().autoCutter());
        assertEquals(DiagnosticPrint.Kind.CALIBRATION, DiagnosticPrint.Kind.values()[0]);
        var calibration = DiagnosticPrint.confirmation(loaded.settings(), DiagnosticPrint.Kind.CALIBRATION);
        assertTrue(calibration.page().lines().stream().anyMatch(line -> line.contains("FONT B - DOUBLE WIDTH")));
        assertTrue(calibration.page().lines().stream().anyMatch(line -> line.contains("UJI KARAKTER")));
        var hybrid = DiagnosticPrint.confirmation(loaded.settings(), DiagnosticPrint.Kind.GRAND_TOTAL);
        assertTrue(hybrid.page().lines().stream().anyMatch(line -> line.contains("D - BITMAP BOLD +4 PT")));
        assertEquals(oldSettings, Files.readString(path));
        assertEquals(loaded.settings(), store.load().settings());
    }

    @Test void keepsTheSubmissionGuardAndDoesNotRetryAnAmbiguousHybridJob() throws Exception {
        var settings = settings(EscPosProfile.J82BT_TEST, true);
        var page = GrandTotalDiagnostic.build(settings).page();
        var entered = new CountDownLatch(1);
        var release = new CountDownLatch(1);
        var writes = new AtomicInteger();
        var diagnostic = new DiagnosticPrint(new PrinterBackend() {
            @Override public Queues queues() { return new Queues(List.of(settings.printerName()), ""); }
            @Override public Submission submit(String queue, byte[] data) {
                assertEquals(settings.printerName(), queue);
                assertArrayEquals(page.data(), data);
                writes.incrementAndGet();
                entered.countDown();
                try { assertTrue(release.await(5, TimeUnit.SECONDS)); }
                catch (InterruptedException error) { throw new AssertionError(error); }
                return new Submission(State.UNKNOWN, 100, "Status print belum diketahui.");
            }
        });
        var worker = Executors.newSingleThreadExecutor();
        try {
            var printing = worker.submit(() -> diagnostic.submit(settings, page));
            assertTrue(entered.await(5, TimeUnit.SECONDS));
            assertEquals(PrinterBackend.State.NOT_SENT, diagnostic.submit(settings, page).state());
            release.countDown();
            assertEquals(PrinterBackend.State.UNKNOWN, printing.get(5, TimeUnit.SECONDS).state());
            assertEquals(1, writes.get());
        } finally {
            release.countDown();
            worker.shutdownNow();
        }
    }

    private static PrinterSettings settings(EscPosProfile profile, boolean cutter) {
        return new PrinterSettings(1, "Printer Kasir (fixture)", PrinterSettings.Engine.NATIVE,
            EscPosProfile.Font.B, 80, cutter, profile);
    }

    private static Rectangle actualInk(BufferedImage image) {
        var bounds = new Rectangle();
        boolean found = false;
        for (int y = 0; y < image.getHeight(); y++) for (int x = 0; x < image.getWidth(); x++) {
            int pixel = image.getRGB(x, y);
            assertTrue(pixel == 0xff000000 || pixel == 0xffffffff, "Non-binary pixel");
            if (pixel != 0xff000000) continue;
            if (found) bounds.add(new Rectangle(x, y, 1, 1));
            else { bounds.setBounds(x, y, 1, 1); found = true; }
        }
        assertTrue(found);
        return bounds;
    }

    private static void assertSameInk(GrandTotalRaster.Line reference, GrandTotalRaster.Line adjusted) {
        for (int group = 0; group < 2; group++) {
            Rectangle a = group == 0 ? reference.labelInk() : reference.amountInk();
            Rectangle b = group == 0 ? adjusted.labelInk() : adjusted.amountInk();
            assertEquals(a.getSize(), b.getSize());
            var expected = reference.bitmap().getRGB(a.x, a.y, a.width, a.height, null, 0, a.width);
            var actual = adjusted.bitmap().getRGB(b.x, b.y, b.width, b.height, null, 0, b.width);
            assertArrayEquals(expected, actual, "Calibrated layout must keep each digit and glyph");
        }
    }

    private record Raster(int stride, int height, byte[] pixels, int next) {}
    private record NativeLine(String text, int font, int size, boolean bold) {}
    private record Parsed(List<Raster> rasters, List<NativeLine> lines, List<Integer> margins, int cutCount) {}

    private static Parsed read(byte[] data) {
        var nativeText = new ByteArrayOutputStream();
        var rasters = new ArrayList<Raster>();
        var lines = new ArrayList<NativeLine>();
        var margins = new ArrayList<Integer>();
        int cut = 0, font = 0, size = 0;
        boolean bold = false;
        for (int i = 0; i < data.length;) {
            int value = data[i++] & 255;
            if (value == EscPosEncoder.ESC) {
                int command = data[i++];
                if (command == '@' || command == '2') continue;
                int arg = data[i++];
                if (command == 'M') font = arg;
                if (command == 'E') bold = arg == 1;
            } else if (value == EscPosEncoder.GS) {
                int command = data[i++];
                switch (command) {
                    case 'L', 'W' -> { margins.add(littleEndian(data, i)); i += 2; }
                    case '!' -> size = data[i++];
                    case 'V' -> { cut++; i++; }
                    case 'v' -> {
                        assertEquals('0', data[i++]);
                        assertEquals(0, data[i++]);
                        int stride = littleEndian(data, i), height = littleEndian(data, i + 2);
                        i += 4;
                        int next = i + stride * height;
                        rasters.add(new Raster(stride, height, Arrays.copyOfRange(data, i, next), next));
                        i = next;
                    }
                    default -> fail("Unexpected GS command " + command);
                }
            } else if (value == '\n') {
                lines.add(new NativeLine(nativeText.toString(StandardCharsets.US_ASCII), font, size, bold));
                nativeText.reset();
            } else {
                nativeText.write(value);
            }
        }
        return new Parsed(rasters, lines, margins, cut);
    }

    private static int littleEndian(byte[] data, int position) {
        return (data[position] & 255) | ((data[position + 1] & 255) << 8);
    }

    private static void assertPayload(BufferedImage expected, Raster raster) {
        assertEquals((expected.getWidth() + 7) / 8, raster.stride());
        assertEquals(expected.getHeight(), raster.height());
        for (int y = 0; y < raster.height(); y++) for (int x = 0; x < raster.stride() * 8; x++) {
            boolean bit = (raster.pixels()[y * raster.stride() + x / 8] & (1 << (7 - x % 8))) != 0;
            assertEquals(x < expected.getWidth() && expected.getRGB(x, y) == 0xff000000, bit);
        }
    }
}
