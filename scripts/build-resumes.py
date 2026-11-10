#!/usr/bin/env python3
"""Generate public resume PDFs from the same data as the HTML resume pages."""
import json
from pathlib import Path
from html import escape
from datetime import date, datetime, timezone
import os
from hashlib import sha256
import reportlab
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont
from reportlab.lib import colors
from reportlab.lib.styles import ParagraphStyle
from reportlab.platypus import SimpleDocTemplate, Paragraph, KeepTogether

ROOT = Path(__file__).resolve().parents[1]
profile = json.loads((ROOT / 'src/data/resumes/profile.json').read_text())
# Embed ReportLab's bundled Bitstream Vera fonts for consistent display across viewers.
font_dir = Path(reportlab.__file__).parent / "fonts"
pdfmetrics.registerFont(TTFont("ResumeSans", str(font_dir / "Vera.ttf")))
pdfmetrics.registerFont(TTFont("ResumeSans-Bold", str(font_dir / "VeraBd.ttf")))
os.environ["SOURCE_DATE_EPOCH"] = str(int(datetime.fromisoformat(profile["updated"]).replace(tzinfo=timezone.utc).timestamp()))
styles = {
 'name': ParagraphStyle('name',fontName='ResumeSans',fontSize=22,leading=26,spaceAfter=4),
 'title': ParagraphStyle('title',fontName='ResumeSans',fontSize=12,leading=16,spaceAfter=5),
 'contact': ParagraphStyle('contact',fontName='ResumeSans',fontSize=8.5,leading=12,spaceAfter=10),
 'body': ParagraphStyle('body',fontName='ResumeSans',fontSize=9,leading=11.5,spaceAfter=5),
 'section': ParagraphStyle('section',fontName='ResumeSans-Bold',fontSize=10,leading=13,spaceBefore=8,spaceAfter=4,keepWithNext=True),
 'job': ParagraphStyle('job',fontName='ResumeSans-Bold',fontSize=9.2,leading=12,spaceBefore=5,spaceAfter=2,keepWithNext=True),
 'meta': ParagraphStyle('meta',fontName='ResumeSans',fontSize=8,leading=11,textColor=colors.HexColor('#444444'),spaceAfter=4,keepWithNext=True),
 'bullet': ParagraphStyle('bullet',fontName='ResumeSans',fontSize=9,leading=11.5,leftIndent=8,firstLineIndent=-8,spaceAfter=4),
}
def clean(text):
 return escape(text.replace('—','-').replace('–','-').replace('’',"'"))
def p(text,style='body'):
 return Paragraph(clean(text), styles[style])
updated = date.fromisoformat(profile['updated']).strftime('%B %d, %Y').replace(' 0', ' ')
def footer(canvas,doc):
 canvas.setFont('ResumeSans',7.5);canvas.setFillColor(colors.HexColor('#555555'))
 canvas.drawString(42,27,f"{profile['name']} | adpena.com | Updated {updated}")
 canvas.drawRightString(570,27,str(doc.page))
 if doc.page > 1:
  canvas.drawString(42,774,f"{profile['name']} | {doc.title.split(' - ', 1)[-1]}")

for focus,version in profile['versions'].items():
 out=ROOT/'public/resumes'/version['pdfFilename'];out.parent.mkdir(parents=True,exist_ok=True)
 if version.get('pdfMode') == 'approved-original':
  if sha256(out.read_bytes()).hexdigest() != version['pdfSha256']:
   raise ValueError('Approved original resume PDF differs from the verified source. Do not regenerate it.')
  print(f'{out} (verified approved original; unchanged)')
  continue
 doc=SimpleDocTemplate(str(out),pagesize=(612,792),leftMargin=42,rightMargin=42,topMargin=34,bottomMargin=42,title=f"Alejandro Peña - {version['title']}",author='Alejandro Peña',invariant=1)
 contact = f"<link href=\"{profile['phoneHref']}\">{clean(profile['phone'])}</link> | {clean(profile['location'])} | <link href=\"mailto:{escape(profile['email'], quote=True)}\">{clean(profile['email'])}</link><br/>" + ' | '.join(f'<link href="{escape(link["href"], quote=True)}">{clean(link["label"])}</link>' for link in version.get('links', profile['links']))
 flow=[p(profile['name'],'name'),p(version['title'],'title'),Paragraph(contact,styles['contact']),p(version['summary']),p('Skills','section'),p(version['skills']),p('Experience','section')]
 for job in profile['experience']:
  flow += [p(job['role'],'job'),p(job['organization']+' | '+job['dates'],'meta')]
  flow += [KeepTogether([p('- '+point,'bullet')]) for point in job[focus]]
 if version['projects']:
  flow += [p('Selected work','section')]
 for project in version['projects']:
  flow += [Paragraph(f'<link href="https://adpena.com{project["href"]}">{clean(project["title"])}</link>',styles['job']),p(project['text'])]
 if version.get('civic'):
  flow += [p('Civic engagement','section'),p(version['civic'])]
 flow += [p('Education & certification','section')]+[p(line) for line in profile['education']]
 doc.build(flow,onFirstPage=footer,onLaterPages=footer)
 print(out)
