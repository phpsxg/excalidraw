import unittest
from pathlib import Path
from fontTools.ttLib import TTFont
class FontRelease(unittest.TestCase):
 def test_release_coverage(self):
  for version in ('0.1','0.2'):
   path=Path(__file__).parent/'releases'/f'OpenLabsSketch-{version}.woff2'
   self.assertTrue(path.exists())
   font=TTFont(path)
   self.assertTrue(set(map(ord,'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789')).issubset(font.getBestCmap()))
   self.assertEqual(font.flavor,'woff2')
if __name__=='__main__': unittest.main()
