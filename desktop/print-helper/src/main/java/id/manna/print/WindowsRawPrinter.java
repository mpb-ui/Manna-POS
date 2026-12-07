package id.manna.print;

import com.sun.jna.Memory;
import com.sun.jna.Native;
import com.sun.jna.Platform;
import com.sun.jna.Pointer;
import com.sun.jna.Structure;
import com.sun.jna.WString;
import com.sun.jna.ptr.IntByReference;
import com.sun.jna.ptr.PointerByReference;
import com.sun.jna.win32.StdCallLibrary;
import java.io.IOException;
import java.util.ArrayList;
import java.util.TreeSet;

import static id.manna.print.PrinterBackend.State.*;

/** Unicode Winspool calls. JNA loads the Windows DLL only for local printer operations. */
public final class WindowsRawPrinter implements PrinterBackend {
    private static final int PRINTER_ENUM_LOCAL = 2, PRINTER_ENUM_CONNECTIONS = 4;
    private static final int ERROR_FILE_NOT_FOUND = 2, ERROR_INSUFFICIENT_BUFFER = 122;
    private static final int MAX_ENUM_BYTES = 8 * 1024 * 1024;
    private static final int PRINTER_STATUS_PAPER_OUT = 0x10, PRINTER_STATUS_OFFLINE = 0x80,
        PRINTER_STATUS_PAUSED = 0x01, PRINTER_STATUS_PAPER_JAM = 0x08, PRINTER_STATUS_NOT_AVAILABLE = 0x1000;

    public interface Spooler extends StdCallLibrary {
        boolean EnumPrintersW(int flags, WString name, int level, Pointer data, int size,
                             IntByReference needed, IntByReference returned);
        boolean GetDefaultPrinterW(Pointer name, IntByReference chars);
        boolean OpenPrinterW(WString name, PointerByReference printer, Pointer defaults);
        boolean GetPrinterW(Pointer printer, int level, Pointer data, int size, IntByReference needed);
        int StartDocPrinterW(Pointer printer, int level, DocInfo info);
        boolean StartPagePrinter(Pointer printer);
        boolean WritePrinter(Pointer printer, Pointer data, int size, IntByReference written);
        boolean EndPagePrinter(Pointer printer);
        boolean EndDocPrinter(Pointer printer);
        boolean AbortPrinter(Pointer printer);
        boolean ClosePrinter(Pointer printer);
    }

    @Structure.FieldOrder({"pDocName", "pOutputFile", "pDatatype"})
    public static class DocInfo extends Structure {
        public WString pDocName = new WString("Manna Print Helper - Uji ESC/POS");
        public WString pOutputFile;
        public WString pDatatype = new WString("RAW");
    }

    @Structure.FieldOrder({"pPrinterName", "pServerName", "attributes"})
    public static class PrinterInfo4 extends Structure {
        public Pointer pPrinterName, pServerName;
        public int attributes;

        public PrinterInfo4() {}
        public PrinterInfo4(Pointer p) { super(p); read(); }
    }

    private static class WindowsLibrary {
        static final Spooler INSTANCE = Native.load("Winspool.drv", Spooler.class);
    }

    @Override public Queues queues() throws IOException {
        if (!Platform.isWindows()) throw new IOException("Daftar printer RAW tersedia pada Windows.");
        try {
            return queues(WindowsLibrary.INSTANCE);
        } catch (LinkageError error) {
            throw new IOException("Integrasi Windows Print Spooler tidak tersedia.", error);
        }
    }

    private static Queues queues(Spooler api) throws IOException {
        var names = new TreeSet<String>(String.CASE_INSENSITIVE_ORDER);
        var needed = new IntByReference();
        var returned = new IntByReference();
        int flags = PRINTER_ENUM_LOCAL | PRINTER_ENUM_CONNECTIONS;
        boolean measured = api.EnumPrintersW(flags, null, 4, null, 0, needed, returned);
        if (!measured && Native.getLastError() != ERROR_INSUFFICIENT_BUFFER) {
            throw new IOException(windowsError("EnumPrinters"));
        }
        int size = needed.getValue();
        if (size < 0 || size > MAX_ENUM_BYTES) throw new IOException("Daftar printer Windows terlalu besar.");
        if (size != 0) {
            try (Memory buffer = new Memory(size)) {
                if (!api.EnumPrintersW(flags, null, 4, buffer, size, needed, returned)) {
                    throw new IOException(windowsError("EnumPrinters"));
                }
                int rowSize = new PrinterInfo4().size(), count = returned.getValue();
                if (count < 0 || (long) count * rowSize > size) throw new IOException("Daftar printer Windows tidak valid.");
                for (int i = 0; i < count; i++) {
                    var entry = new PrinterInfo4(buffer.share((long) i * rowSize));
                    if (entry.pPrinterName == null) continue;
                    String name = entry.pPrinterName.getWideString(0);
                    if (!name.isBlank() && name.length() <= 512 && name.chars().noneMatch(Character::isISOControl)) names.add(name);
                }
            }
        }
        return new Queues(new ArrayList<>(names), defaultName(api));
    }

    private static String defaultName(Spooler api) {
        var chars = new IntByReference();
        api.GetDefaultPrinterW(null, chars);
        if (chars.getValue() <= 0 || chars.getValue() > 513) return "";
        try (Memory buffer = new Memory((long) chars.getValue() * Native.WCHAR_SIZE)) {
            return api.GetDefaultPrinterW(buffer, chars) ? buffer.getWideString(0) : "";
        }
    }

    @Override public Submission submit(String printer, byte[] data) {
        if (!Platform.isWindows()) {
            return new Submission(FAILED_BEFORE_SUBMISSION, 0, "Native ESC/POS membutuhkan Windows Print Spooler.");
        }
        try {
            return submit(WindowsLibrary.INSTANCE, printer, data);
        } catch (LinkageError error) {
            return new Submission(FAILED_BEFORE_SUBMISSION, 0, "Integrasi Windows Print Spooler tidak tersedia.");
        }
    }

    static Submission submit(Spooler api, String printer, byte[] data) {
        if (printer == null || printer.isBlank()) return new Submission(NOT_SENT, 0, "Pilih printer Windows terlebih dahulu.");
        if (data.length == 0) return new Submission(NOT_SENT, 0, "Dokumen uji kosong.");

        var handle = new PointerByReference();
        boolean opened;
        try {
            opened = api.OpenPrinterW(new WString(printer), handle, null);
        } catch (RuntimeException | LinkageError error) {
            return new Submission(FAILED_BEFORE_SUBMISSION, 0, "Windows Print Spooler tidak dapat membuka printer.");
        }
        if (!opened) return new Submission(FAILED_BEFORE_SUBMISSION, 0, windowsError("OpenPrinter"));
        Pointer h = handle.getValue();
        if (h == null) return new Submission(FAILED_BEFORE_SUBMISSION, 0, "Windows tidak memberikan handle printer.");

        int jobId = 0;
        boolean attemptedWrite = false, committed = false;
        try (Memory buffer = new Memory(data.length)) {
            String problem = paperOrQueueProblem(api, h);
            if (problem != null) return new Submission(FAILED_BEFORE_SUBMISSION, 0, problem);
            buffer.write(0, data, 0, data.length);
            jobId = api.StartDocPrinterW(h, 1, new DocInfo());
            if (jobId == 0) return new Submission(FAILED_BEFORE_SUBMISSION, 0, windowsError("StartDocPrinter"));
            if (!api.StartPagePrinter(h)) return new Submission(FAILED_BEFORE_SUBMISSION, jobId, windowsError("StartPagePrinter"));

            var written = new IntByReference();
            attemptedWrite = true;
            boolean ok = api.WritePrinter(h, buffer, data.length, written);
            int count = written.getValue();
            if (count > 0 && count < data.length) {
                return new Submission(PARTIAL, jobId, count + " dari " + data.length + " byte diterima.");
            }
            if (!ok || count != data.length) return new Submission(UNKNOWN, jobId, windowsError("WritePrinter"));
            if (!api.EndPagePrinter(h)) return new Submission(UNKNOWN, jobId, windowsError("EndPagePrinter"));
            if (!api.EndDocPrinter(h)) return new Submission(UNKNOWN, jobId, windowsError("EndDocPrinter"));
            committed = true;
            return new Submission(ACCEPTED, jobId, "");
        } catch (RuntimeException | LinkageError error) {
            return new Submission(attemptedWrite ? UNKNOWN : FAILED_BEFORE_SUBMISSION, jobId, "Komunikasi dengan Windows Print Spooler terputus.");
        } finally {
            // Aborting an incomplete job is best effort. It cannot recall paper
            // already printed by direct-mode printers, so never change the outcome here.
            try {
                if (jobId != 0 && !committed) api.AbortPrinter(h);
            } catch (RuntimeException | LinkageError ignored) {
                // Closing the native handle must still be attempted.
            } finally {
                try { api.ClosePrinter(h); }
                catch (RuntimeException | LinkageError ignored) { /* Do not resubmit. */ }
            }
        }
    }

    private static String paperOrQueueProblem(Spooler api, Pointer h) {
        try (Memory status = new Memory(4)) {
            // PRINTER_INFO_6 is a DWORD. Drivers may not report the device state.
            if (!api.GetPrinterW(h, 6, status, 4, new IntByReference())) return null;
            int flags = status.getInt(0);
            if ((flags & PRINTER_STATUS_PAPER_OUT) != 0) return "Antrean melaporkan kertas habis.";
            if ((flags & PRINTER_STATUS_PAPER_JAM) != 0) return "Antrean melaporkan kertas macet.";
            if ((flags & (PRINTER_STATUS_OFFLINE | PRINTER_STATUS_NOT_AVAILABLE | PRINTER_STATUS_PAUSED)) != 0) {
                return "Antrean melaporkan printer offline, dijeda, atau tidak tersedia.";
            }
            return null;
        }
    }

    private static String windowsError(String operation) {
        int code = Native.getLastError();
        if (operation.equals("OpenPrinter") && (code == 1801 || code == ERROR_FILE_NOT_FOUND)) {
            return "Printer Windows tidak ditemukan. Buka Printer Settings dan pilih kembali.";
        }
        return operation + " gagal (Windows " + code + ").";
    }
}
