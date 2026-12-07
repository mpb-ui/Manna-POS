package id.manna.print;

import java.awt.BorderLayout;
import javax.swing.*;
import net.sf.jasperreports.engine.JasperPrint;
import net.sf.jasperreports.swing.*;

/** Transaction documents always use the existing driver-aware Jasper print path in Phase 1. */
final class ThermalViewer extends JFrame {
    private final LocalPrinterSettings settings;
    private final PrinterBackend printers;
    private final JTextArea status = new JTextArea();

    ThermalViewer(JasperPrint report) {
        this(report, LocalPrinterSettings.forCurrentUser(), new WindowsRawPrinter());
    }

    ThermalViewer(JasperPrint report, LocalPrinterSettings settings, PrinterBackend printers) {
        super(report == null ? "Manna Print Helper" : "JasperViewer · Manna Print · " + report.getName());
        this.settings = settings;
        this.printers = printers;
        add(report == null ? launcher() : document(report), BorderLayout.CENTER);
        status.setFont(UIManager.getFont("Label.font"));
        status.setEditable(false);
        status.setFocusable(false);
        status.setLineWrap(true);
        status.setWrapStyleWord(true);
        status.setBorder(BorderFactory.createCompoundBorder(
            BorderFactory.createMatteBorder(1, 0, 0, 0, UIManager.getColor("Separator.foreground")),
            BorderFactory.createEmptyBorder(7, 10, 7, 10)));
        refreshStatus();
        add(status, BorderLayout.SOUTH);
        setDefaultCloseOperation(JFrame.EXIT_ON_CLOSE);
        setSize(report == null ? 655 : 780, report == null ? 275 : 860);
        setLocationRelativeTo(null);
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

    private JRViewer document(JasperPrint report) {
        JRViewer viewer = new JRViewer(report) {
            @Override protected JRViewerToolbar createToolbar() {
                return new JRViewerToolbar(viewerContext) {
                    {
                        // Use the protected toolbar extension point, not component
                        // positions or translated tooltip text, to replace Print.
                        for (var listener : btnPrint.getActionListeners()) btnPrint.removeActionListener(listener);
                        var row = btnPrint.getParent();
                        row.add(settingsButton(), row.getComponentZOrder(btnPrint) + 1);
                        btnPrint.addActionListener(event -> {
                            btnPrint.setEnabled(false);
                            JasperPrint current = viewerContext.getJasperPrint();
                            new SwingWorker<Void, Void>() {
                                @Override protected Void doInBackground() throws Exception {
                                    ThermalPrinter.print(current);
                                    return null;
                                }
                                @Override protected void done() {
                                    try { get(); }
                                    catch (Exception error) {
                                        Throwable cause = error.getCause() == null ? error : error.getCause();
                                        JOptionPane.showMessageDialog(ThermalViewer.this,
                                            cause.getMessage(), "Manna Print Helper", JOptionPane.ERROR_MESSAGE);
                                    } finally { btnPrint.setEnabled(true); }
                                }
                            }.execute();
                        });
                    }
                };
            }
        };
        viewer.setZoomRatio(1.25f);
        return viewer;
    }

    private JButton settingsButton() {
        var button = new JButton("Printer Settings", UIManager.getIcon("FileView.computerIcon"));
        button.addActionListener(event -> new PrinterSettingsDialog(this, settings, printers, this::refreshStatus).setVisible(true));
        return button;
    }

    private void refreshStatus() {
        var loaded = settings.load();
        var current = loaded.settings();
        String line = "Cetak dokumen: JasperReports · Roboto Mono · pilih printer di Windows Print Dialog";
        if (!loaded.warning().isEmpty()) line += "\n" + loaded.warning();
        else if (!current.printerName().isEmpty()) {
            line += "\nUji cetak tersimpan: " + current.printerName() + " · ";
            line += current.printingEngine() == PrinterSettings.Engine.NATIVE
                ? "Native ESC/POS · Font " + current.nativeFont() + " · 80 mm"
                : "JasperReports · Roboto Mono";
        }
        status.setRows(line.contains("\n") ? 2 : 1);
        status.setText(line);
        revalidate();
    }
}
