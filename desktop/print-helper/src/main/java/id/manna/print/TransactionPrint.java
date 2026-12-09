package id.manna.print;

import com.fasterxml.jackson.databind.JsonNode;
import java.io.IOException;
import java.util.concurrent.atomic.AtomicBoolean;
import net.sf.jasperreports.engine.JasperPrint;

import static id.manna.print.PrinterBackend.State.*;

/** Pins the rendered bytes and local settings to one claimed document. */
final class TransactionPrint {
    private final JsonNode data;
    private final LocalPrinterSettings settings;
    private final LocalPrinterSettings.Loaded original;
    private final PrinterBackend printers;
    private final AtomicBoolean sending = new AtomicBoolean();
    private final boolean nativeEngine;
    private volatile boolean sentOrUncertain;
    private NativeDocumentRenderer.Document nativeDocument;
    private String nativeError = "";

    TransactionPrint(JsonNode data, LocalPrinterSettings settings, PrinterBackend printers) {
        this.data = data.deepCopy();
        this.settings = settings;
        this.printers = printers;
        original = settings.load();
        nativeEngine = original.settings().printingEngine() == PrinterSettings.Engine.NATIVE
            && original.warning().isEmpty() && supportsNative(data);
        if (nativeEngine) {
            try {
                if (code().isBlank() || !this.data.path("items").isArray() || this.data.path("items").isEmpty()
                        || (!ThermalDocumentText.isWorkOrder(this.data) && this.data.path("rows").isEmpty())) {
                    throw new IOException("Dokumen transaksi tidak lengkap.");
                }
                var rendered = NativeDocumentRenderer.render(this.data, original.settings());
                if (rendered.data().length == 0 || rendered.lines().isEmpty()) {
                    throw new IOException("Dokumen kosong.");
                }
                nativeDocument = rendered;
            } catch (IOException | IllegalArgumentException error) {
                nativeError = error.getMessage();
            }
        }
    }

    private static boolean supportsNative(JsonNode data) {
        return data.path("schemaVersion").isIntegralNumber() && data.path("schemaVersion").asInt() == 1
            && switch (data.path("kind").asText()) {
                case "invoice", "payment", "work-order" -> true;
                default -> false;
            };
    }

    boolean usesNative() { return nativeEngine; }
    NativeDocumentRenderer.Document nativeDocument() { return nativeDocument; }
    String nativeError() { return nativeError; }
    PrinterSettings chosen() { return original.settings(); }
    boolean settingsChanged() { return !original.equals(settings.load()); }
    boolean canFallback() { return nativeEngine && !sending.get() && !sentOrUncertain; }
    String code() { return ThermalDocumentText.value(data, "code"); }

    String warning() {
        if (!original.warning().isEmpty()) return original.warning();
        if (original.settings().printingEngine() == PrinterSettings.Engine.NATIVE && !nativeEngine) {
            return "Jenis dokumen ini menggunakan JasperReports.";
        }
        return "";
    }

    boolean supportsDigitalReceipt() { return DigitalReceiptRenderer.supports(data); }

    DigitalReceiptRenderer.Layout digitalReceipt() throws IOException { return DigitalReceiptRenderer.layout(data); }

    JasperPrint jasper() throws Exception { return new ReceiptRenderer().render(data); }

    private PrinterBackend.Submission staleSettings() {
        return new PrinterBackend.Submission(NOT_SENT, 0,
            "Pengaturan printer berubah. Buka kembali dokumen dari POS untuk menggunakan pengaturan terbaru.");
    }

    PrinterBackend.Submission submit() {
        if (!sending.compareAndSet(false, true)) {
            return new PrinterBackend.Submission(NOT_SENT, 0, "Pengiriman sedang berlangsung.");
        }
        try {
            if (sentOrUncertain) {
                return new PrinterBackend.Submission(NOT_SENT, 0,
                    "Periksa printer dan antrean. Buka dokumen lagi dari POS jika perlu cetak ulang.");
            }
            if (nativeDocument == null) {
                return new PrinterBackend.Submission(NOT_SENT, 0, "Dokumen Native ESC/POS belum disiapkan.");
            }
            if (settingsChanged()) return staleSettings();
            String queue;
            try {
                queue = printers.queues().find(chosen().printerName());
            } catch (IOException | RuntimeException error) {
                return new PrinterBackend.Submission(FAILED_BEFORE_SUBMISSION, 0, "Daftar printer tidak dapat diperiksa.");
            }
            if (queue == null) {
                return new PrinterBackend.Submission(FAILED_BEFORE_SUBMISSION, 0,
                    "Printer tersimpan tidak ditemukan. Buka Printer Settings dan pilih kembali.");
            }
            if (settingsChanged()) return staleSettings();
            var bytes = nativeDocument.data();
            if (bytes.length == 0) return new PrinterBackend.Submission(NOT_SENT, 0, "Dokumen kosong.");
            // Once a call might have reached WritePrinter, only the transport
            // can certify that repeating the job or changing engines is safe.
            sentOrUncertain = true;
            try {
                var result = printers.submit(queue, bytes.clone());
                sentOrUncertain = switch (result.state()) {
                    case ACCEPTED, PARTIAL, UNKNOWN -> true;
                    case NOT_SENT, FAILED_BEFORE_SUBMISSION -> false;
                };
                return result;
            } catch (RuntimeException | LinkageError error) {
                return new PrinterBackend.Submission(UNKNOWN, 0, "Komunikasi dengan Windows Print Spooler terputus.");
            }
        } finally {
            sending.set(false);
        }
    }
}
