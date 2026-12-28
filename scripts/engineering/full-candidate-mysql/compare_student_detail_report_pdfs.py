"""Independently compare the teacher switch fixture's two downloaded PDFs offline.

Run student-detail-report-export.cjs DIST after switch on each bundle with
REPORT_SAMPLE_PDF set to a different file (same Chromium, fonts and timezone).
Then: python3 compare_student_detail_report_pdfs.py baseline.pdf candidate.pdf
Requires Poppler CLI and Tesseract English; not a dependency of the hosted gate.
"""
import filecmp
import re
import subprocess
import sys
import tempfile
from pathlib import Path


def cli(*args):
    return subprocess.run(args, check=True, capture_output=True, text=True).stdout


def compare_pairs(left, right, count, label):
    if len(left) != count or len(right) != count:
        raise ValueError(f"Expected {count} {label}, got {len(left)} and {len(right)}")
    for a, b in zip(left, right):
        if not filecmp.cmp(a, b, shallow=False):
            raise ValueError(f"Different {label}: {a.name} and {b.name}")


def compare(before, after):
    sizes = [p.stat().st_size for p in [before, after]]
    if sizes[1] >= sizes[0] / 2:
        raise ValueError(f"Expected at least a 50% saving on the 19-row fixture: {sizes}")
    with tempfile.TemporaryDirectory() as work:
        work = Path(work)
        pages, sections = [], []
        for label, pdf in [('before', before), ('after', after)]:
            info = cli('pdfinfo', '-f', '1', '-l', '2', pdf)
            if not re.search(r'^Pages:\s+2\s*$', info, re.M) or len(re.findall(
                r'^Page\s+[12] size:\s+595\.28 x 841\.89 pts \(A4\)', info, re.M
            )) != 2:
                raise ValueError(f"Expected two A4 pages: {pdf}")
            cli('pdftoppm', '-r', '150', pdf, work / f'{label}-page')
            cli('pdfimages', pdf, work / f'{label}-image')  # Native-resolution PPMs, not PDF bytes.
            pages.append(sorted(work.glob(f'{label}-page-*.ppm')))
            sections.append(sorted(work.glob(f'{label}-image-*.ppm')))
        compare_pairs(*pages, 2, '150-DPI page renders')
        compare_pairs(*sections, 5, 'native RGB images')
        text = '\n'.join(cli('tesseract', page, 'stdout', '-l', 'eng', '--psm', '6') for page in pages[1])
        if re.findall(r'Export-71-(\d+)\b', text) != list(map(str, range(1, 20))):
            raise ValueError('OCR did not read all nineteen Course 71 grade rows in order')
    print(f"PASS {sizes[0]} -> {sizes[1]} bytes; 2 A4 page renders and 5 native RGB images identical; OCR 1..19")


if __name__ == '__main__':
    before, after = (Path(arg).resolve(strict=True) for arg in sys.argv[1:])
    compare(before, after)
