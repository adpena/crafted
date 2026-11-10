# Public resume maintenance

`src/data/resumes/profile.json` supplies the browser-readable resumes. The general resume is visible from Home and About at `/resume`. The software version remains at `/resume/software` for existing links, but is removed from navigation and the sitemap and carries a noindex response header. Hiding a link is not access control: the software page and PDF remain public.

## Approved original PDF

The general resume download is the original approved HDC PDF, renamed `Alejandro_Pena_Resume.pdf` without changing its bytes, layout, fonts, metadata, or links. Its SHA-256 is `fcec1fdba709b50b2d1a39f132313a0b68fdf5a65feee737d643685c3d6ce987` (115,201 bytes). Application-specific source metadata is intentionally preserved to retain the exact file. The user approved displaying the personal email and phone from this resume on both resume pages and PDFs; the rest of the site's contact settings are unchanged.

The HTML general resume uses the approved profile, all experience bullets, tools, and civic experience. Both versions share the approved chronology: Rodriguez's legislative director role was 2020–2021 after communications director service in 2017–2020; Martinez Fischer/MALC employment begins April 2015. The software version retains its technical summary, skills, projects, and GitHub link.

Keep these stable page and PDF URLs:

- `/resume`; `/resumes/Alejandro_Pena_Resume.pdf`
- `/resume/software`; `/resumes/Alejandro_Pena_Software_Resume.pdf`
- Legacy `/resume/research` redirects to `/resume`.
- Legacy `/resumes/alejandro-pena-research.pdf` redirects to the general PDF.
- Legacy `/resumes/alejandro-pena-software.pdf` redirects to the software PDF.

Each page provides View PDF and Download PDF links to the same file. Browser preferences may open or save a PDF; the semantic HTML page remains browser-readable. Do not add dated public copies.

## Maintenance and verification

Run `python3 scripts/build-resumes.py` with ReportLab installed. It verifies the original general PDF's hash and refuses a mismatch; it never redraws that PDF. It regenerates only the software PDF, embedding ReportLab's bundled Vera fonts and deriving contact links and the update date from the shared data. To replace the approved original in the future, obtain a newly approved source and update the recorded hash after verifying the bytes.

Review all rendered pages, links, contact details, shared chronology, and served redirects. The original general PDF is two pages; the software PDF is one. A visual review is not accessible PDF tagging certification. The release guard hashes public artifacts; rerun all portfolio gates before any authorized publication.
