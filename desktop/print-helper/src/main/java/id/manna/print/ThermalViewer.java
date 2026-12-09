package id.manna.print;

import java.awt.BorderLayout;
import java.awt.GraphicsEnvironment;
import java.awt.image.BufferedImage;
import java.awt.event.WindowAdapter;
import java.awt.event.WindowEvent;
import javax.swing.*;
import net.sf.jasperreports.engine.JasperPrint;
import net.sf.jasperreports.swing.*;

final class ThermalViewer extends JFrame {
    private final LocalPrinterSettings settings;
    private final PrinterBackend printers;
    private final TransactionPrint transaction;
    private final JTextArea status = new JTextArea();
    private final JPanel preview = new JPanel(new BorderLayout());
    private final JButton printButton = new JButton("Print");
    private final JButton jasperFallback = new JButton("Buka di JasperReports");
    private JButton engineSettings;
    private ReceiptPreview receiptPreview;
    private JasperPrint receiptReport;
    private boolean thermalReady;
    private JButton jasperPrint;
    private boolean nativeEngine;
    private boolean busy;
    private String outcome = "";

    ThermalViewer(JasperPrint report) {
        this(report, LocalPrinterSettings.forCurrentUser(), new WindowsRawPrinter());
    }

    ThermalViewer(JasperPrint report, LocalPrinterSettings settings, PrinterBackend printers) {
        this(report, null, settings, printers);
    }

    ThermalViewer(JasperPrint report, TransactionPrint transaction, LocalPrinterSettings settings, PrinterBackend printers) {
        this.settings = settings;
        this.printers = printers;
        this.transaction = transaction;
        nativeEngine = report == null && transaction != null;
        if (transaction != null && transaction.supportsDigitalReceipt()) {
            receiptReport = report;
            engineSettings = settingsButton();
            printButton.addActionListener(event -> {
                if (nativeEngine) submitNative();
                else submitJasper(receiptReport, printButton);
            });
            jasperFallback.addActionListener(event -> openJasperFallback());
            receiptPreview = new ReceiptPreview(transaction, engineSettings, printButton, jasperFallback, this::loadReceiptThermal);
            setTitle(nativeEngine ? "Native ESC/POS · Manna Print · " + transaction.code()
                : "JasperViewer · Manna Print · " + report.getName());
            preview.add(receiptPreview);
        } else if (nativeEngine) {
            setTitle("Native ESC/POS · Manna Print · " + transaction.code());
            preview.add(nativeDocument());
        } else if (report != null) {
            setTitle("JasperViewer · Manna Print · " + report.getName());
            preview.add(jasperDocument(report, false));
        } else {
            setTitle("Manna Print Helper");
            preview.add(launcher());
        }
        add(preview, BorderLayout.CENTER);
        status.setFont(UIManager.getFont("Label.font"));
        status.setEditable(false);
        status.setFocusable(false);
        status.setLineWrap(true);
        status.setWrapStyleWord(true);
        status.setBorder(BorderFactory.createCompoundBorder(
            BorderFactory.createMatteBorder(1, 0, 0, 0, UIManager.getColor("Separator.foreground")),
            BorderFactory.createEmptyBorder(7, 10, 7, 10)));
        add(status, BorderLayout.SOUTH);
        refreshStatus();
        setDefaultCloseOperation(JFrame.EXIT_ON_CLOSE);
        var screen = GraphicsEnvironment.getLocalGraphicsEnvironment().getMaximumWindowBounds();
        boolean standalone = report == null && transaction == null;
        setSize(Math.min(standalone ? 720 : 780, screen.width), Math.min(standalone ? 275 : 860, screen.height));
        if (receiptPreview != null) setMinimumSize(new java.awt.Dimension(Math.min(560, screen.width), Math.min(360, screen.height)));
        setLocationRelativeTo(null);
        addWindowListener(new WindowAdapter() {
            @Override public void windowActivated(WindowEvent event) {
                if (!busy) refreshStatus();
            }
        });
    }

    private JPanel launcher() {
        var panel = new JPanel(new BorderLayout());
        var toolbar = new JToolBar();
        toolbar.setFloatable(false);
        var print = new JButton("Print");
        print.setEnabled(false);
        toolbar.add(print);
        toolbar.add(settingsButton());
        panel.add(toolbar, BorderLayout.NORTH);
        panel.add(new JLabel("Buka dokumen melalui Manna POS. Gunakan Printer Settings untuk uji cetak lokal.",
            SwingConstants.CENTER), BorderLayout.CENTER);
        return panel;
    }

    private JPanel nativeDocument() {
        var panel = new JPanel(new BorderLayout());
        var toolbar = new JToolBar();
        toolbar.setFloatable(false);
        printButton.addActionListener(event -> submitNative());
        toolbar.add(printButton);
        engineSettings = settingsButton();
        toolbar.add(engineSettings);
        jasperFallback.setVisible(false);
        jasperFallback.addActionListener(event -> openJasperFallback());
        toolbar.add(jasperFallback);
        panel.add(toolbar, BorderLayout.NORTH);
        panel.add(NativeDocumentPreview.panel(transaction.nativeDocument(), transaction.chosen().printerName()), BorderLayout.CENTER);
        return panel;
    }

    private void loadReceiptThermal() {
        if (thermalReady) return;
        thermalReady = true;
        if (!nativeEngine) {
            receiptPreview.setThermal(jasperDocument(receiptReport, true));
            return;
        }
        var document = transaction.nativeDocument();
        new SwingWorker<BufferedImage, Void>() {
            @Override protected BufferedImage doInBackground() { return NativeDocumentPreview.image(document); }

            @Override protected void done() {
                if (!nativeEngine || !isDisplayable()) return;
                try {
                    receiptPreview.setThermal(NativeDocumentPreview.panel(document, transaction.chosen().printerName(), get()));
                } catch (Exception error) {
                    receiptPreview.setThermal(new JLabel("Thermal Preview gagal dibuka.", SwingConstants.CENTER));
                }
            }
        }.execute();
    }

    private void submitNative() {
        if (busy || !printButton.isEnabled()) return;
        int defaultClose = getDefaultCloseOperation();
        setDefaultCloseOperation(DO_NOTHING_ON_CLOSE);
        busy = true;
        printButton.setEnabled(false);
        engineSettings.setEnabled(false);
        jasperFallback.setVisible(false);
        updateStatus("Mengirim dokumen ke Windows Print Spooler…");
        new SwingWorker<PrinterBackend.Submission, Void>() {
            @Override protected PrinterBackend.Submission doInBackground() {
                return transaction.submit();
            }

            @Override protected void done() {
                try { outcome = get().message(); }
                catch (Exception error) {
                    outcome = "Status hasil cetak tidak dapat dipastikan. Periksa printer dan antrean sebelum mencetak ulang.";
                } finally {
                    busy = false;
                    setDefaultCloseOperation(defaultClose);
                    engineSettings.setEnabled(true);
                    refreshStatus();
                }
            }
        }.execute();
    }

    private void openJasperFallback() {
        if (busy || !jasperFallback.isVisible() || !transaction.canFallback() || transaction.settingsChanged()) return;
        busy = true;
        printButton.setEnabled(false);
        engineSettings.setEnabled(false);
        jasperFallback.setVisible(false);
        updateStatus("Menyiapkan JasperViewer…");
        new SwingWorker<JasperPrint, Void>() {
            @Override protected JasperPrint doInBackground() throws Exception { return transaction.jasper(); }

            @Override protected void done() {
                try {
                    JasperPrint report = get();
                    nativeEngine = false;
                    if (receiptPreview != null) {
                        receiptReport = report;
                        thermalReady = false;
                        if (receiptPreview.thermalSelected()) loadReceiptThermal();
                    } else {
                        preview.removeAll();
                        preview.add(jasperDocument(report, false));
                    }
                    setTitle("JasperViewer · Manna Print · " + report.getName());
                    outcome = "JasperViewer siap. Klik Print untuk memilih printer.";
                    preview.revalidate();
                    preview.repaint();
                } catch (Exception error) {
                    outcome = "JasperViewer gagal dibuka. Buka kembali dokumen dari POS.";
                } finally {
                    busy = false;
                    engineSettings.setEnabled(true);
                    refreshStatus();
                }
            }
        }.execute();
    }

    private JRViewer jasperDocument(JasperPrint report, boolean embedded) {
        JRViewer viewer = new JRViewer(report) {
            @Override protected JRViewerToolbar createToolbar() {
                return new JRViewerToolbar(viewerContext) {
                    {
                        for (var listener : btnPrint.getActionListeners()) btnPrint.removeActionListener(listener);
                        if (embedded) {
                            btnPrint.setVisible(false);
                        } else {
                            var row = btnPrint.getParent();
                            row.add(settingsButton(), row.getComponentZOrder(btnPrint) + 1);
                            jasperPrint = btnPrint;
                            btnPrint.addActionListener(event -> submitJasper(viewerContext.getJasperPrint(), btnPrint));
                        }
                    }
                };
            }
        };
        viewer.setZoomRatio(1.25f);
        return viewer;
    }

    private void submitJasper(JasperPrint report, JButton button) {
        if (busy || !button.isEnabled()) return;
        if (transaction != null && transaction.settingsChanged()) { refreshStatus(); return; }
        busy = true;
        button.setEnabled(false);
        new SwingWorker<Void, Void>() {
            @Override protected Void doInBackground() throws Exception {
                ThermalPrinter.print(report);
                return null;
            }

            @Override protected void done() {
                try { get(); }
                catch (Exception error) {
                    Throwable cause = error.getCause() == null ? error : error.getCause();
                    JOptionPane.showMessageDialog(ThermalViewer.this,
                        cause.getMessage(), "Manna Print Helper", JOptionPane.ERROR_MESSAGE);
                } finally {
                    busy = false;
                    refreshStatus();
                }
            }
        }.execute();
    }

    private JButton settingsButton() {
        var button = new JButton("Printer Settings", UIManager.getIcon("FileView.computerIcon"));
        button.addActionListener(event -> {
            if (!busy) new PrinterSettingsDialog(this, settings, printers, this::refreshStatus).setVisible(true);
        });
        return button;
    }

    private void refreshStatus() {
        if (busy) return;
        boolean changed = transaction != null && transaction.settingsChanged();
        if (jasperPrint != null) jasperPrint.setEnabled(!changed);
        if (receiptPreview != null && !nativeEngine) printButton.setEnabled(!changed);
        if (nativeEngine) {
            var choice = transaction.chosen();
            boolean eligible = !changed && transaction.canFallback();
            printButton.setEnabled(eligible);
            jasperFallback.setVisible(eligible && !outcome.isEmpty());
            String details = choice.printerName() + " · Native ESC/POS · Font " + choice.nativeFont()
                + " · " + choice.paperWidthMm() + " mm · Auto Cutter " + (choice.autoCutter() ? "aktif" : "nonaktif");
            String message = outcome.isEmpty() ? "Pratinjau siap. Klik Print untuk mengirim dokumen." : outcome;
            if (!transaction.canFallback()) message += " Buka kembali dari POS jika perlu cetak ulang.";
            if (changed) message += " Pengaturan berubah. Buka kembali dokumen dari POS.";
            updateStatus(details + "\n" + message);
            return;
        }

        String driver = "JasperReports · Roboto Mono · pilih printer di Windows Print Dialog";
        if (transaction != null) {
            String message = changed ? "Pengaturan berubah. Buka kembali dokumen dari POS." : transaction.warning();
            if (!outcome.isEmpty() && message.isEmpty()) message = outcome;
            updateStatus(driver + (message.isEmpty() ? "" : "\n" + message));
            return;
        }
        var loaded = settings.load();
        var current = loaded.settings();
        String line = "Default cetak: " + driver;
        if (!loaded.warning().isEmpty()) line += "\n" + loaded.warning();
        else if (current.printingEngine() == PrinterSettings.Engine.NATIVE) {
            line = current.printerName() + " · Native ESC/POS · Font " + current.nativeFont() + " · " + current.paperWidthMm() + " mm";
            line += "\nPengaturan ini digunakan saat membuka dokumen POS.";
        }
        updateStatus(line);
    }

    private void updateStatus(String message) {
        status.setRows(message.contains("\n") ? 3 : 1);
        status.setText(message);
        revalidate();
    }
}
