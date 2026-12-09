package id.manna.print;
import com.fasterxml.jackson.databind.*;
import com.fasterxml.jackson.databind.node.*;
import net.sf.jasperreports.engine.*;
import net.sf.jasperreports.engine.type.HorizontalTextAlignEnum;
import net.sf.jasperreports.engine.type.LineStyleEnum;
import java.util.List;
import org.junit.jupiter.api.Test;
import static org.junit.jupiter.api.Assertions.*;
class ReceiptRendererTest {
 final ObjectMapper json=new ObjectMapper();
 ObjectNode fixture(){
  ObjectNode d=json.createObjectNode();d.put("schemaVersion",1).put("kind","invoice").put("code","INV-103126-001").put("customerName","Smoke House").put("phone","1172").put("date","31 Okt 2026, 09:00 WITA").put("shopName","Manna Print").put("shopAddress","Jl. Mangga Golek, Labuan Bajo | WA: 082247299578").put("status","Belum Lunas").put("cashier","Kasir").put("sequence",1)
   .put("footer","Harap bawa nota ini saat pengambilan barang.\nBarang yang sudah dibeli tidak dapat ditukar atau dikembalikan.")
   .put("slogan","Print apa saja, di Manna aja!");
  d.putArray("items").addObject().put("name","Kalender Dinding").put("quantity","2 pcs").put("price","Rp 220.000").put("note","12 lembar + 1 cover").putArray("details").add("Ukuran A3");
  d.putArray("rows").addObject().put("label","Grand Total").put("value","Rp 220.000").put("style","grand");return d;
 }
 @Test void singlePageHeightIncludesAllItemsAndFooter() throws Exception {
  ObjectNode d=fixture();JasperPrint shortReport=new ReceiptRenderer().render(d);ArrayNode items=(ArrayNode)d.path("items");
  for(int i=0;i<30;i++)items.addObject().put("name","Produk panjang ABCDEFGHIJKLMNOPQRSTUVWXYZABCDEFGHIJKLMN "+i).put("quantity","100.000 lbr").put("price","Rp 9.999.999.999").put("note","Ukuran 80 × 85 cm\nJangan dilipat\nLebihan 5 cm/sisi").putArray("details").add("Cream, Cetak 1 Sisi");
  JasperPrint report=new ReceiptRenderer().render(d);assertEquals(1,report.getPages().size());assertTrue(report.getPageHeight()>shortReport.getPageHeight());
  StringBuilder texts=new StringBuilder();for(JRPrintElement e:report.getPages().get(0).getElements()){
   assertTrue(e.getX()>=0&&e.getX()+e.getWidth()<=report.getPageWidth());assertTrue(e.getY()+e.getHeight()<=report.getPageHeight());
   if(e instanceof JRPrintText text)texts.append(text.getFullText());
  }
  assertTrue(texts.toString().replaceAll("\\s+", " ").contains(d.path("footer").asText().replace('\n', ' ')));
  assertTrue(texts.toString().contains("Manna aja!"));assertTrue(texts.toString().contains("Grand Total"));assertTrue(texts.toString().contains("29"));
 }
 @Test void workOrderUsesOnlyProductionFieldsEvenIfMoneyIsPresent() throws Exception{
  ObjectNode d=fixture();d.put("kind","work-order").put("deadline","01 Nov 2026, 09:00 WITA");JasperPrint r=new ReceiptRenderer().render(d);StringBuilder text=new StringBuilder();
  for(JRPrintElement e:r.getPages().get(0).getElements())if(e instanceof JRPrintText t)text.append(t.getFullText());
  assertTrue(text.toString().contains("WORK ORDER"));assertTrue(text.toString().contains("Kalender Dinding"));assertFalse(text.toString().contains("Rp"));assertFalse(text.toString().contains("Cashier"));assertFalse(text.toString().contains("Grand Total"));
 }
 @Test void shopLinesAndMetadataShareAlignedColumnsInBothFallbackLayouts() throws Exception {
  for (String kind : List.of("invoice", "work-order")) {
   var doc = fixture().put("kind", kind).put("date", "8 Des 2026, 17.12 WITA")
     .put("deadline", "9 Des 2026, 14.00 WITA")
     .put("customerName", "PT Contoh Percetakan Nusantara Kantor Cabang Labuan Bajo");
   var elements = new ReceiptRenderer().render(doc).getPages().get(0).getElements();
   var fields = elements.stream().filter(JRPrintText.class::isInstance).map(JRPrintText.class::cast).toList();
   var separators = fields.stream().filter(text -> text.getFullText().equals(":")).toList();
   assertEquals(kind.equals("invoice") ? 4 : 3, separators.size());
   assertEquals(1, separators.stream().map(JRPrintText::getX).distinct().count());
   var date = findText(fields, "8 Des 2026, 17:12");
   var phone = findText(fields, "1172");
   assertEquals(HorizontalTextAlignEnum.LEFT, date.getHorizontalTextAlign());
   assertEquals(HorizontalTextAlignEnum.LEFT, phone.getHorizontalTextAlign());
   assertEquals(date.getX(), phone.getX());
   if (kind.equals("invoice")) {
    assertEquals(1, elements.stream().filter(JRPrintImage.class::isInstance).count());
    assertEquals(1, fields.stream().filter(text -> text.getFullText().equals("Manna Print")).count());
    int y = -1;
    for (var text : List.of("Manna Print", "Jl. Mangga Golek, Labuan Bajo", "WA: 0822 4729 9578")) {
     JRPrintText line = findText(fields, text);
     assertEquals(text, line.getFullText());
     assertEquals(HorizontalTextAlignEnum.CENTER, line.getHorizontalTextAlign());
     assertTrue(line.getY() > y);
     y = line.getY();
    }
    var customer = findText(fields, "PT Contoh");
    assertEquals(date.getX(), customer.getX());
    assertEquals(doc.path("customerName").asText(), customer.getFullText().replace('\n', ' '));
   } else {
    var deadline = findText(fields, "9 Des 2026, 14:00");
    assertEquals(date.getX(), deadline.getX());
    assertEquals("Roboto Mono Bold", deadline.getFontName());
   }
  }
 }
 @Test void workOrderMeasuresFullWidthDetailsAndBorderForLongProductionNotes() throws Exception {
  ObjectNode doc = fixture();
  doc.put("kind", "work-order").put("customerName", "Koperasi Usaha Kreatif Labuan Bajo Cabang Komodo").put("deadline", "Lihat per item");
  ArrayNode items = (ArrayNode) doc.path("items");
  ObjectNode first = (ObjectNode) items.get(0);
  first.put("name", "Sticker A3+ White Matte Edisi Festival Flores untuk Kemasan Produk Lokal").put("quantity", "1.000 lbr")
    .put("note", "Jangan potong tepi putih.\n\n" + "Lepaskan satu per satu dan susun sesuai kelompok. ".repeat(8) + "Baris terakhir tetap terbaca.");
  first.putArray("details").add("+ Mata Ayam × 12 titik").add("Deadline: 7 Des, 14.00 WITA");
  items.addObject().put("name", "Mug Custom").put("quantity", "3 pcs").put("note", "  \n  ");

  JasperPrint report = new ReceiptRenderer().render(doc);
  assertEquals(1, report.getPages().size());
  var elements = report.getPages().get(0).getElements();
  var fields = elements.stream().filter(JRPrintText.class::isInstance).map(JRPrintText.class::cast).toList();
  JRPrintText customer = findText(fields, "Koperasi Usaha");
  JRPrintText product = findText(fields, "Sticker A3+");
  JRPrintText quantity = findText(fields, "1.000 lbr");
  JRPrintText detail = findText(fields, "+ Mata Ayam");
  JRPrintText noteLabel = findText(fields, "Catatan:");
  JRPrintText note = findText(fields, "Jangan potong");
  assertEquals(17.25f, customer.getFontSize());
  assertTrue(customer.getFullText().contains("\n"));
  assertEquals(8.25f, findText(fields, "WORK ORDER").getFontSize());
  for (String label : List.of("Deadline", "Lihat per item")) {
   var deadline = fields.stream().filter(field -> field.getFullText().equals(label)).findFirst().orElseThrow();
   assertEquals(9f, deadline.getFontSize());
   assertEquals("Roboto Mono Bold", deadline.getFontName());
  }
  assertEquals(9.75f, product.getFontSize());
  assertTrue(product.getFullText().contains("\n"));
  assertEquals(12f, quantity.getFontSize());
  assertEquals("Roboto Mono Bold", quantity.getFontName());
  assertEquals(HorizontalTextAlignEnum.RIGHT, quantity.getHorizontalTextAlign());
  assertEquals(product.getY(), quantity.getY());
  assertTrue(product.getX() + product.getWidth() < quantity.getX());
  assertEquals(ReceiptRenderer.LEFT + ReceiptRenderer.WIDTH, quantity.getX() + quantity.getWidth());
  assertEquals(ReceiptRenderer.LEFT, detail.getX());
  assertEquals(ReceiptRenderer.WIDTH, detail.getWidth());
  assertTrue(detail.getY() > product.getY() + product.getHeight());
  assertEquals(1, fields.stream().filter(field -> field.getFullText().equals("Catatan:")).count());
  assertEquals("Roboto Mono Bold", noteLabel.getFontName());
  assertEquals("Roboto Mono Medium", note.getFontName());
  assertTrue(note.getFullText().contains("\n\n"));
  assertTrue(note.getFullText().replaceAll("\\s+", " ").contains("Baris terakhir tetap terbaca."));

  var lines = elements.stream().filter(JRPrintLine.class::isInstance).map(JRPrintLine.class::cast).toList();
  var border = lines.stream().filter(line -> line.getWidth() == 1 && line.getHeight() > 1).findFirst().orElseThrow();
  assertEquals(noteLabel.getY(), border.getY());
  assertEquals(note.getY() + note.getHeight(), border.getY() + border.getHeight());
  assertEquals(1.5f, border.getLinePen().getLineWidth());
  assertEquals(1, lines.stream().filter(line -> line.getLinePen().getLineStyle() == LineStyleEnum.DASHED).count());
  var closingRule = lines.get(lines.size() - 1);
  assertEquals(LineStyleEnum.SOLID, closingRule.getLinePen().getLineStyle());
  assertEquals(report.getPageHeight() - 11, closingRule.getY());
 }

 private JRPrintText findText(List<JRPrintText> fields, String start) {
  return fields.stream().filter(field -> field.getFullText().startsWith(start)).findFirst().orElseThrow();
 }
 @Test void invoiceAndPaymentUseBoldBlackGrandTotalWithoutSolidBackground() throws Exception {
  for(String kind:new String[]{"invoice","payment"}){
   ObjectNode d=fixture();d.put("kind",kind);
   JasperPrint r=new ReceiptRenderer().render(d);int grandTexts=0;
   for(JRPrintElement e:r.getPages().get(0).getElements()){
    if(e instanceof JRPrintRectangle)assertNotEquals(net.sf.jasperreports.engine.type.ModeEnum.OPAQUE,e.getMode());
    if(e instanceof JRPrintText t){
     assertEquals(java.awt.Color.BLACK,t.getForecolor());
     assertFalse(Boolean.TRUE.equals(t.isBold()));
     assertFalse(Boolean.TRUE.equals(t.isItalic()));
     if(t.getFullText().equals("Grand Total")||t.getFullText().equals("Rp 220.000")){
      assertEquals("Roboto Mono Bold",t.getFontName());assertEquals(12f,t.getFontSize());grandTexts++;
     }
    }
   }
   assertEquals(2,grandTexts,kind);
  }
 }
 @Test void hybridReceiptUsesFullWidthAndOneHeaderAndAlignsChargeTotals() throws Exception {
  ObjectNode d=fixture();d.put("receiptLayout",2);
  ObjectNode first=(ObjectNode)d.path("items").get(0);
  first.put("unitPrice","110.000").put("productSubtotal","220.000").put("itemTotal","245.000");
  first.putArray("additionalCharges").addObject().put("name","Biaya Design A").put("calculation","25.000 × 1 desain").put("subtotal","25.000");
  ((ArrayNode)d.path("items")).addObject().put("name","Mug").put("unitPrice","40.000").put("quantity","3 pcs").put("productSubtotal","120.000");
  var report=new ReceiptRenderer().render(d);
  List<JRPrintText> fields=report.getPages().get(0).getElements().stream().filter(JRPrintText.class::isInstance).map(JRPrintText.class::cast).toList();
  for(String value:List.of("HARGA","JUMLAH","SUBTOTAL"))assertEquals(1,fields.stream().filter(t->t.getFullText().equals(value)).count(),value);
  assertFalse(fields.stream().anyMatch(text -> List.of("Total item", "245.000").contains(text.getFullText())));
  assertEquals("245.000", first.path("itemTotal").asText());
  JRPrintText name=fields.stream().filter(t->t.getFullText().equals("Kalender Dinding")).findFirst().orElseThrow();
  assertEquals(ReceiptRenderer.WIDTH,name.getWidth());assertEquals(9.75f,name.getFontSize());
  for(String value:List.of("220.000","25.000")){
   JRPrintText t=fields.stream().filter(x->x.getFullText().equals(value)).findFirst().orElseThrow();
   assertEquals(HorizontalTextAlignEnum.RIGHT,t.getHorizontalTextAlign());
   assertEquals(ReceiptRenderer.LEFT+ReceiptRenderer.WIDTH,t.getX()+t.getWidth());
  }
  assertEquals(ReceiptRenderer.LEFT, findText(fields, "+ Biaya Design A").getX());
  var calculation = findText(fields, "25.000 × 1 desain");
  assertEquals(ReceiptRenderer.LEFT, calculation.getX());
  assertEquals(6, findText(fields, "Mug").getY() - (calculation.getY() + calculation.getHeight()));
  var status = findText(fields, "Belum Lunas");
  var grand = findText(fields, "Grand Total");
  assertEquals(grand.getFontName(), status.getFontName());
  assertEquals(grand.getFontSize(), status.getFontSize());
  var rules = report.getPages().get(0).getElements().stream().filter(JRPrintLine.class::isInstance)
    .map(JRPrintLine.class::cast).toList();
  assertEquals(5, rules.size());
  assertTrue(rules.stream().allMatch(line -> line.getWidth() == ReceiptRenderer.WIDTH
    && line.getLinePen().getLineStyle() == LineStyleEnum.SOLID));
  assertEquals(3,fields.stream().map(JRPrintText::getFontName).distinct().count());
 }
 @Test void protocolAcceptsBrowserAndWindowsEquivalentUris(){
  String t="Aa0-_"+"b".repeat(38);
  for(String uri:new String[]{"mannaprint://open?job="+t,"mannaprint://open/?job="+t,"MANNAPRINT://OPEN/?job="+t,"mannaprint://open/?job="+t.replace("-","%2D").replace("_","%5F")})assertEquals(t,Main.token(uri),uri);
 }
 @Test void protocolRejectsExtraCommandsEndpointsAndMalformedCapabilities(){
  String t="a".repeat(43);
  for(String bad:new String[]{"https://evil.test", "mannaprint://open/?job="+t+"&url=https://evil.test", "mannaprint://open?job=short", "mannaprint://open?job="+t+"\" --self-test x", "mannaprint://open/path?job="+t,"mannaprint://open:80/?job="+t,"mannaprint://user@open/?job="+t,"mannaprint://evil.test/?job="+t,"mannaprint://open/?job="+t+"#ignored","mannaprint://open/?job="+t+"&job="+t,"mannaprint://open/?job=%26"+t,"mannaprint://open/?job="+t+"%0A","mannaprint://open/?job=%zz","mannaprint://open/?JOB="+t,"mannaprint://open/?job="+t+"+","mannaprint:open?job="+t})assertThrows(IllegalArgumentException.class,()->Main.token(bad),bad);
  assertThrows(IllegalArgumentException.class,()->Main.token(null));
 }
}
