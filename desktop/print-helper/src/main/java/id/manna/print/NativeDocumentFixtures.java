package id.manna.print;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import java.io.IOException;

/** Offline examples of the same payload the print job returns. */
final class NativeDocumentFixtures {
    private NativeDocumentFixtures() {}

    static JsonNode data(DiagnosticPrint.Kind kind) throws IOException {
        return switch (kind) {
            case RECEIPT -> Main.JSON.readTree(RECEIPT);
            case LARGE_RECEIPT -> largeReceipt();
            case PAYMENT_DP -> downPayment();
            case WORK_ORDER -> Main.JSON.readTree(WORK_ORDER);
            case LONG_WORK_ORDER -> Main.JSON.readTree(WORK_ORDER.replace(
                "Bajo Creative", "PT Contoh Percetakan Nusantara Kantor Cabang Labuan Bajo Unit Produksi dan Pengemasan"));
            default -> throw new IllegalArgumentException("Jenis uji dokumen tidak didukung.");
        };
    }

    private static JsonNode largeReceipt() throws IOException {
        var data = (ObjectNode) Main.JSON.readTree(RECEIPT);
        data.put("code", "UJI-NOTA-BESAR");
        data.putArray("items").addObject()
            .put("name", "Paket cetak dan produksi contoh").put("unitPrice", "125.000.000")
            .put("quantity", "10 paket").put("productSubtotal", "1.250.000.000");
        var rows = data.putArray("rows");
        rows.addObject().put("label", "Grand Total").put("value", "Rp1.250.000.000").put("style", "grand");
        rows.addObject().put("label", "Bayar").put("value", "Rp1.250.000.000");
        rows.addObject().put("label", "Metode").put("value", "TRANSFER");
        rows.addObject().put("label", "Total dibayar").put("value", "Rp1.250.000.000");
        rows.addObject().put("label", "Sisa Tagihan").put("value", "Rp0");
        return data;
    }

    private static JsonNode downPayment() throws IOException {
        var data = (ObjectNode) Main.JSON.readTree(RECEIPT);
        data.put("kind", "payment").put("status", "Belum Lunas")
            .put("reference", "BUKTI PEMBAYARAN · UJI-DP-001");
        var rows = data.putArray("rows");
        rows.addObject().put("label", "Grand Total").put("value", "Rp1.250.000").put("style", "grand");
        rows.addObject().put("label", "Bayar").put("value", "Rp500.000");
        rows.addObject().put("label", "Uang diterima").put("value", "Rp500.000");
        rows.addObject().put("label", "Kembali").put("value", "Rp0");
        rows.addObject().put("label", "Metode").put("value", "TUNAI");
        rows.addObject().put("label", "Total dibayar saat transaksi").put("value", "Rp500.000");
        rows.addObject().put("label", "Sisa saat transaksi").put("value", "Rp750.000");
        return data;
    }

    private static final String RECEIPT = """
        {"schemaVersion":1,"kind":"invoice","receiptLayout":2,"code":"UJI-NOTA-001",
         "date":"8 Des 2026, 17:12","customerName":"Bajo Creative","phone":"1234",
         "shopName":"Manna Print","shopAddress":"Jl. Mangga Golek, Labuan Bajo | WA: 082247299578",
         "warning":"DOKUMEN UJI","cashier":"Kasir Contoh","status":"Lunas","sequence":1,
         "items":[
           {"name":"Print A3+ AP260","quantity":"48 lbr","unitPrice":"18.000","productSubtotal":"864.000",
            "details":["1 Sisi","+ Laminating A3"],"note":"Cetak sesuai file final."},
           {"name":"FL 280 Glossy","quantity":"2 lbr","unitPrice":"180.000","productSubtotal":"360.000",
            "details":["Ukuran: 300 × 200 cm"],"itemTotal":"386.000",
            "additionalCharges":[
              {"name":"Mata Ayam","calculation":"500 × 12 titik","subtotal":"6.000"},
              {"name":"Seaming Lem","calculation":"2.500 × 8 m","subtotal":"20.000"}]}
         ],
         "rows":[{"label":"Grand Total","value":"Rp1.250.000","style":"grand"},
                 {"label":"Bayar","value":"Rp1.250.000"},{"label":"Uang diterima","value":"Rp1.300.000"},
                 {"label":"Kembali","value":"Rp50.000"},{"label":"Metode","value":"TUNAI"},
                 {"label":"Total dibayar","value":"Rp1.250.000"},{"label":"Sisa Tagihan","value":"Rp0"}],
         "footer":"Harap bawa nota ini saat pengambilan barang.\\nBarang yang sudah dibeli tidak dapat ditukar atau dikembalikan.",
         "slogan":"Print apa saja, di Manna aja!"}
        """;

    private static final String WORK_ORDER = """
        {"schemaVersion":1,"kind":"work-order","code":"UJI-SPK-001","customerName":"Bajo Creative","phone":"1234",
         "date":"8 Des 2026, 17:12","deadline":"Lihat per item","warning":"DOKUMEN UJI",
         "items":[
           {"name":"Print A3+ AP260","quantity":"50 lbr",
            "details":["1 Sisi","+ Laminating A3 × 50 lbr","+ Potong Pas Gambar","Deadline: 9 Des 2026, 10:00"],
            "note":"Jangan potong tepi putih.\\nSimpan lembar yang selesai pada meja finishing dan pisahkan contoh untuk diperiksa sebelum dikemas."},
           {"name":"FL 280 Glossy","quantity":"2 lbr",
            "details":["Ukuran gambar: 300 × 200 cm","Lebihan 2 cm/sisi","Ukuran akhir: 304 × 204 cm",
                       "Roll placement: 320 cm","+ Mata Ayam × 12 titik (sudut dan sisi)","+ Seaming Lem × 8 m","Deadline: 9 Des 2026, 14:00"]},
           {"name":"Sticker A3+ White Matte untuk Label Produk dengan Nama Panjang","quantity":"5 lbr",
            "details":["Objek: 5 × 5 cm","52 pcs/lembar","Total objek: 260 pcs","+ Kisscut","Deadline: 9 Des 2026, 14:00"]}
         ]}
        """;
}
