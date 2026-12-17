import { expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import profile from '../src/data/resumes/profile.json';

it('keeps approved chronology, public contact details, and software focus', () => {
  expect(profile.email).toBe('adpena@gmail.com');
  expect(profile.updated).toBe('2026-12-17');
  expect(profile.experience[2].role).toBe('Legislative Director 2020–2021 | Communications Director 2017–2020');
  expect(profile.experience[2].dates).toBe('January 2017–November 2021');
  expect(profile.experience[3].dates).toBe('April 2015–January 2017');
  expect(profile.versions.software.projects).toHaveLength(3);
  expect(profile.versions.software.links[0].href).toBe('https://github.com/adpena');
  expect(profile.experience[3].software.join(' ')).not.toContain('intern');
  expect(profile.phone).toBe('(512) 808-7500');
  expect(JSON.stringify(profile)).not.toMatch(/school-finance/);
});
it('keeps distinct stable resume pages and matching PDF paths', () => {
  const page = readFileSync('src/components/ResumePage.astro', 'utf8');
  expect(readFileSync('src/pages/resume/[focus].astro', 'utf8')).toContain('Astro.redirect("/resume", 301)');
  expect(page).toContain('/resumes/${version.pdfFilename}');
  for (const focus of ['software', 'research']) {
    expect(readFileSync(`public/resumes/${profile.versions[focus as 'software' | 'research'].pdfFilename}`).subarray(0, 5).toString()).toBe('%PDF-');
  }
});

it('preserves approved PDF bytes and hides only the software navigation', () => {
  const pdf = readFileSync('public/resumes/Alejandro_Pena_Resume.pdf');
  expect(createHash('sha256').update(pdf).digest('hex')).toBe(profile.versions.research.pdfSha256);
  expect(profile.versions.research.pdfMode).toBe('approved-original');
  expect(readFileSync('src/components/WorkWithMe.astro', 'utf8')).not.toContain('/resume/software');
  expect(readFileSync('src/pages/sitemap.xml.ts', 'utf8')).not.toContain('/resume/software');
  const config = readFileSync('astro.config.mjs', 'utf8');
  expect(config).toContain('"/resumes/alejandro-pena-research.pdf": "/resumes/Alejandro_Pena_Resume.pdf"');
  expect(config).toContain('"/resumes/alejandro-pena-software.pdf": "/resumes/Alejandro_Pena_Software_Resume.pdf"');
});

it('keeps the public legislative resume in line with the approved experience', () => {
  expect(profile.experience[1].research[1]).toContain('made support staff eligible for raises');
  expect(profile.experience[1].research[1]).not.toContain('reserving 25%');
  expect(profile.experience[2].research.at(-1)).toContain('RedAppl');
  expect(profile.versions.research.skills).toMatch(/; VAN\.$/);
});
