"""Build JVM font resources from the same licensed fonts used by the POS."""
from pathlib import Path
from fontTools.ttLib import TTFont
from fontTools.varLib.instancer import instantiateVariableFont
import shutil
root=Path(__file__).resolve().parents[2]
out=Path(__file__).resolve().parent/'target/generated-resources'
(out/'fonts').mkdir(parents=True,exist_ok=True)
source = root / 'public/fonts/roboto-mono'
for name, weight in [('Medium', 500), ('SemiBold', 600), ('Bold', 700)]:
    variable = TTFont(source / 'RobotoMono.woff2', recalcTimestamp=False)
    font = instantiateVariableFont(variable, {'wght': weight}, updateFontNames=True)
    font.flavor=None
    assert 'fvar' not in font and font['OS/2'].usWeightClass == weight
    assert font['name'].getDebugName(6) == f'RobotoMono-{name}'
    font.save(out / f'fonts/RobotoMono-{name}.ttf')
shutil.copyfile(source/'OFL.txt',out/'fonts/OFL-RobotoMono.txt')
shutil.copyfile(root/'public/manna-receipt-logo.png',out/'manna-logo.png')
