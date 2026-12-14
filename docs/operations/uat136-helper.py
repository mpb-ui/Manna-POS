from pathlib import Path
root = Path('desktop/print-helper')
def change(path, pairs):
    file = root / path
    data = file.read_text(encoding='utf8')
    for old,new in pairs:
        assert old in data,old
        data=data.replace(old,new)
    file.write_text(data,encoding='utf8')
src='src/main/java/id/manna/print/'
change(src+'Main.java',[('https://manna-pos.onrender.com','https://manna-136-device-uat-0r78.onrender.com'),('"mannaprint"','"mannaprintuat136"')])
change(src+'LocalPrinterSettings.java',[('"MannaPrintHelper"','"MannaPrintHelperUAT136"')])
change('src/test/java/id/manna/print/ReceiptRendererTest.java',[('mannaprint:', 'mannaprintuat136:'),('MANNAPRINT:', 'MANNAPRINTUAT136:')])
for name in ('Install','Uninstall'):
    change('windows/'+name+'.ps1',[(r'Classes\mannaprint',r'Classes\mannaprintuat136'),(r'MannaPrintHelper\app',r'MannaPrintHelperUAT136\app'),('Manna Print Helper','Manna Print Helper UAT136')] + ([(r'MannaPrintHelper\Uninstall.ps1',r'MannaPrintHelperUAT136\Uninstall.ps1')] if name=='Install' else []))
