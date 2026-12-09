package id.manna.print;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

import static id.manna.print.DiagnosticPrint.Kind.RECEIPT;
import static id.manna.print.PrinterBackend.State.*;
import static org.junit.jupiter.api.Assertions.*;

class TransactionPrintTest {
    @TempDir Path dir;

    private static final String SAVED_QUEUE = "Printer Kasir";
    private static final PrinterSettings NATIVE = new PrinterSettings(1, SAVED_QUEUE, PrinterSettings.Engine.NATIVE,
        EscPosProfile.Font.A, 80, true, EscPosProfile.J82BT_TEST);

    private static class Fixture implements PrinterBackend {
        List<String> names = List.of(SAVED_QUEUE, "Windows Default");
        Submission result = new Submission(ACCEPTED, 17, "");
        final AtomicInteger calls = new AtomicInteger();
        String queue;
        byte[] data;
        @Override public Queues queues() throws IOException { return new Queues(names, "Windows Default"); }
        @Override public Submission submit(String printer, byte[] bytes) {
            calls.incrementAndGet();
            queue = printer;
            data = bytes;
            return result;
        }
    }

    private LocalPrinterSettings config() { return new LocalPrinterSettings(dir.resolve("printer-settings.json")); }
    private JsonNode receipt() throws IOException { return NativeDocumentFixtures.data(RECEIPT); }

    @Test void absentCorruptAndExplicitJasperSettingsUseTheDriverPath() throws Exception {
        var backend = new Fixture();
        var config = config();
        for (int index = 0; index < 3; index++) {
            if (index == 1) Files.writeString(dir.resolve("printer-settings.json"), "{}");
            if (index == 2) config.save(new PrinterSettings(1, SAVED_QUEUE, PrinterSettings.Engine.JASPER,
                EscPosProfile.Font.B, 80, false, EscPosProfile.J82BT_TEST));
            var transaction = new TransactionPrint(receipt(), config, backend);
            assertFalse(transaction.usesNative());
            assertEquals(index == 1, !transaction.warning().isEmpty());
            assertNull(transaction.nativeDocument());
            assertFalse(transaction.jasper().getPages().get(0).getElements().isEmpty());
            assertEquals(NOT_SENT, transaction.submit().state());
        }
        assertEquals(0, backend.calls.get());
    }

    @Test void nativePrintSendsTheExactPreviewOnceToTheConfirmedQueueOnClick() throws Exception {
        var config = config();
        config.save(NATIVE);
        var backend = new Fixture();
        var transaction = new TransactionPrint(receipt(), config, backend);
        assertTrue(transaction.usesNative());
        assertEquals(EscPosProfile.Font.A, transaction.nativeDocument().font());
        assertEquals(0, backend.calls.get());
        assertEquals(ACCEPTED, transaction.submit().state());
        assertEquals(SAVED_QUEUE, backend.queue);
        assertArrayEquals(transaction.nativeDocument().data(), backend.data);
        assertFalse(transaction.canFallback());
        assertEquals(NOT_SENT, transaction.submit().state());
        assertEquals(1, backend.calls.get());
    }

    @Test void missingQueueAndNewConfigurationStopSubmissionBeforeRaw() throws Exception {
        var config = config();
        config.save(NATIVE);
        var backend = new Fixture();
        var transaction = new TransactionPrint(receipt(), config, backend);
        backend.names = List.of("Windows Default");
        assertEquals(FAILED_BEFORE_SUBMISSION, transaction.submit().state());
        assertTrue(transaction.canFallback());
        assertNotNull(transaction.jasper());
        config.save(new PrinterSettings(1, "Windows Default", PrinterSettings.Engine.JASPER,
            EscPosProfile.Font.B, 80, false, EscPosProfile.J82BT_TEST));
        assertTrue(transaction.settingsChanged());
        assertEquals(NOT_SENT, transaction.submit().state());
        assertFalse(new TransactionPrint(receipt(), config, backend).usesNative());
        assertEquals(0, backend.calls.get());
    }

    @Test void failuresAllowExplicitRetryOrFallbackOnlyWhenNoBytesCouldHaveBeenSent() throws Exception {
        var config = config();
        config.save(NATIVE);
        var backend = new Fixture();
        for (var state : List.of(FAILED_BEFORE_SUBMISSION, PARTIAL, UNKNOWN)) {
            backend.result = new PrinterBackend.Submission(state, 1, "fixture");
            backend.calls.set(0);
            var transaction = new TransactionPrint(receipt(), config, backend);
            assertEquals(state, transaction.submit().state());
            assertEquals(state == FAILED_BEFORE_SUBMISSION, transaction.canFallback());
            assertEquals(1, backend.calls.get());
            if (state != FAILED_BEFORE_SUBMISSION) {
                assertEquals(NOT_SENT, transaction.submit().state());
                assertEquals(1, backend.calls.get());
            }
        }
    }

    @Test void unsupportedKindAndEncodingNeverReachRaw() throws Exception {
        var config = config();
        config.save(NATIVE);
        var backend = new Fixture();
        var invalid = (ObjectNode) receipt();
        invalid.put("kind", "pickup");
        var unsupported = new TransactionPrint(invalid, config, backend);
        assertFalse(unsupported.usesNative());
        assertTrue(unsupported.warning().contains("JasperReports"));
        assertEquals(NOT_SENT, unsupported.submit().state());
        invalid.put("kind", "invoice").put("customerName", "Nama 𐐷");
        var badEncoding = new TransactionPrint(invalid, config, backend);
        assertTrue(badEncoding.usesNative());
        assertNull(badEncoding.nativeDocument());
        assertTrue(badEncoding.nativeError().contains("PC437"));
        assertTrue(badEncoding.canFallback());
        assertEquals(NOT_SENT, badEncoding.submit().state());
        var incomplete = (ObjectNode) receipt();
        incomplete.remove("code");
        var missingCode = new TransactionPrint(incomplete, config, backend);
        assertNull(missingCode.nativeDocument());
        assertTrue(missingCode.nativeError().contains("tidak lengkap"));
        assertEquals(NOT_SENT, missingCode.submit().state());
        assertEquals(0, backend.calls.get());
    }

    @Test void concurrentClicksDoNotQueueTwoSpoolerJobs() throws Exception {
        var config = config();
        config.save(NATIVE);
        var started = new CountDownLatch(1);
        var continueWrite = new CountDownLatch(1);
        var backend = new Fixture() {
            @Override public Submission submit(String queue, byte[] bytes) {
                started.countDown();
                try {
                    if (!continueWrite.await(10, TimeUnit.SECONDS)) throw new AssertionError("Test wait expired");
                } catch (InterruptedException error) { throw new AssertionError(error); }
                return super.submit(queue, bytes);
            }
        };
        var transaction = new TransactionPrint(receipt(), config, backend);
        var pool = Executors.newSingleThreadExecutor();
        try {
            var first = pool.submit(transaction::submit);
            assertTrue(started.await(10, TimeUnit.SECONDS));
            assertFalse(transaction.canFallback());
            assertEquals(NOT_SENT, transaction.submit().state());
            continueWrite.countDown();
            assertEquals(ACCEPTED, first.get(10, TimeUnit.SECONDS).state());
            assertEquals(1, backend.calls.get());
        } finally {
            continueWrite.countDown();
            pool.shutdownNow();
        }
    }
}
