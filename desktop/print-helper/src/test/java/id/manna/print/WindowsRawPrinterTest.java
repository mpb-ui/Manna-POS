package id.manna.print;

import com.sun.jna.Native;
import com.sun.jna.Pointer;
import com.sun.jna.WString;
import com.sun.jna.ptr.IntByReference;
import com.sun.jna.ptr.PointerByReference;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import org.junit.jupiter.api.Test;

import static id.manna.print.PrinterBackend.State.*;
import static org.junit.jupiter.api.Assertions.*;

class WindowsRawPrinterTest {
    private static final byte[] DATA = {27, '@', 'A', 10, 29, 'V', 1};

    @Test void sendsExactBytesOnceUsingRawDatatypeAndClosesHandles() {
        var api = new FakeSpooler();
        var result = WindowsRawPrinter.submit(api, "Thermal Café", DATA);
        assertEquals(ACCEPTED, result.state());
        assertEquals(42, result.jobId());
        assertEquals("Thermal Café", api.printer);
        assertEquals("RAW", api.datatype);
        assertArrayEquals(DATA, api.data);
        assertEquals(List.of("open", "status", "start-doc", "start-page", "write", "end-page", "end-doc", "close"), api.calls);
        assertTrue(result.message().contains("diterima Windows Print Spooler"));
    }

    @Test void missingSelectionAndReportedDeviceErrorsDoNotSendAnything() {
        var api = new FakeSpooler();
        assertEquals(NOT_SENT, WindowsRawPrinter.submit(api, "", DATA).state());
        assertEquals(List.of(), api.calls);
        for (int flag : new int[]{0x10, 0x80, 0x01, 0x08, 0x1000}) {
            api = new FakeSpooler();
            api.status = flag;
            var result = WindowsRawPrinter.submit(api, "Thermal", DATA);
            assertEquals(FAILED_BEFORE_SUBMISSION, result.state());
            assertEquals(List.of("open", "status", "close"), api.calls);
        }
    }

    @Test void nativeFailuresBeforeWriteAbortOnlyAnOpenedJob() {
        var api = new FakeSpooler();
        api.failAt = "open";
        assertEquals(FAILED_BEFORE_SUBMISSION, WindowsRawPrinter.submit(api, "Tidak ada", DATA).state());
        assertEquals(List.of("open"), api.calls);
        api = new FakeSpooler();
        api.failAt = "start-doc";
        assertEquals(FAILED_BEFORE_SUBMISSION, WindowsRawPrinter.submit(api, "Thermal", DATA).state());
        assertEquals(List.of("open", "status", "start-doc", "close"), api.calls);
        api = new FakeSpooler();
        api.failAt = "start-page";
        assertEquals(FAILED_BEFORE_SUBMISSION, WindowsRawPrinter.submit(api, "Thermal", DATA).state());
        assertEquals(List.of("open", "status", "start-doc", "start-page", "abort", "close"), api.calls);
    }

    @Test void partialWriteDoesNotRetryOrFinalizeTheJob() {
        for (boolean success : List.of(true, false)) {
            var api = new FakeSpooler();
            api.reportedBytes = 3;
            if (!success) api.failAt = "write";
            var result = WindowsRawPrinter.submit(api, "Thermal", DATA);
            assertEquals(PARTIAL, result.state());
            assertTrue(result.message().contains("3 dari 7 byte"));
            assertEquals(List.of("open", "status", "start-doc", "start-page", "write", "abort", "close"), api.calls);
        }
    }

    @Test void zeroBytesAndEndFailuresStayUncertainAndNeverResubmit() {
        for (String failure : List.of("write", "end-page", "end-doc")) {
            var api = new FakeSpooler();
            api.failAt = failure;
            if (failure.equals("write")) api.reportedBytes = 0;
            var result = WindowsRawPrinter.submit(api, "Thermal", DATA);
            assertEquals(UNKNOWN, result.state());
            assertEquals(1L, api.calls.stream().filter("write"::equals).count());
            assertEquals(List.of("abort", "close"), api.calls.subList(api.calls.size() - 2, api.calls.size()));
        }
    }

    @Test void duplicateDiagnosticSubmissionIsBlockedWhileAnotherWriteIsInFlight() throws Exception {
        var began = new CountDownLatch(1);
        var release = new CountDownLatch(1);
        var submitted = new java.util.concurrent.atomic.AtomicInteger();
        PrinterBackend backend = new PrinterBackend() {
            @Override public Queues queues() { return new Queues(List.of("Thermal"), "Thermal"); }
            @Override public Submission submit(String queue, byte[] data) {
                submitted.incrementAndGet();
                began.countDown();
                try {
                    if (!release.await(5, TimeUnit.SECONDS)) throw new AssertionError("Diagnostic write never released");
                } catch (InterruptedException ex) {
                    Thread.currentThread().interrupt();
                    throw new AssertionError(ex);
                }
                return new Submission(ACCEPTED, 7, "");
            }
        };
        var diagnostic = new DiagnosticPrint(backend);
        var settings = new PrinterSettings(1, "Thermal", PrinterSettings.Engine.NATIVE, EscPosProfile.Font.B, 80, false, EscPosProfile.J82BT_TEST);
        var page = DiagnosticPrint.nativePage(settings);
        var executor = Executors.newSingleThreadExecutor();
        try {
            var first = executor.submit(() -> diagnostic.submit(settings, page));
            assertTrue(began.await(5, TimeUnit.SECONDS));
            assertEquals(NOT_SENT, diagnostic.submit(settings, page).state());
            assertEquals(1, submitted.get());
            release.countDown();
            assertEquals(ACCEPTED, first.get(5, TimeUnit.SECONDS).state());
        } finally {
            release.countDown();
            executor.shutdownNow();
        }
    }

    private static final class FakeSpooler implements WindowsRawPrinter.Spooler {
        final List<String> calls = new ArrayList<>();
        String failAt = "", printer, datatype;
        int status, reportedBytes = -1;
        byte[] data;

        private boolean stage(String description) {
            calls.add(description);
            if (!failAt.equals(description)) return true;
            Native.setLastError(description.equals("open") ? 1801 : 5);
            return false;
        }

        @Override public boolean EnumPrintersW(int flags, WString name, int level, Pointer output, int size,
                                              IntByReference needed, IntByReference returned) { throw new AssertionError(); }

        @Override public boolean GetDefaultPrinterW(Pointer name, IntByReference chars) { throw new AssertionError(); }

        @Override public boolean OpenPrinterW(WString name, PointerByReference ref, Pointer defaults) {
            printer = name.toString();
            if (!stage("open")) return false;
            ref.setValue(Pointer.createConstant(1));
            return true;
        }

        @Override public boolean GetPrinterW(Pointer printer, int level, Pointer buffer, int size, IntByReference needed) {
            assertEquals(6, level);
            assertEquals(4, size);
            buffer.setInt(0, status);
            return stage("status");
        }

        @Override public int StartDocPrinterW(Pointer printer, int level, WindowsRawPrinter.DocInfo info) {
            assertEquals(1, level);
            datatype = info.pDatatype.toString();
            assertNull(info.pOutputFile);
            return stage("start-doc") ? 42 : 0;
        }

        @Override public boolean StartPagePrinter(Pointer printer) { return stage("start-page"); }

        @Override public boolean WritePrinter(Pointer printer, Pointer raw, int size, IntByReference written) {
            data = raw.getByteArray(0, size);
            written.setValue(reportedBytes < 0 ? size : reportedBytes);
            return stage("write");
        }

        @Override public boolean EndPagePrinter(Pointer printer) { return stage("end-page"); }
        @Override public boolean EndDocPrinter(Pointer printer) { return stage("end-doc"); }
        @Override public boolean AbortPrinter(Pointer printer) { return stage("abort"); }
        @Override public boolean ClosePrinter(Pointer printer) { return stage("close"); }
    }
}
