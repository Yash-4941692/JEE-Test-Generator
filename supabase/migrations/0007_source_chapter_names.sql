-- 0007: chapter names follow the chapter-wise PYQ set the bank is imported from
--
-- Source: pdf.questions.examgoal.com/past-years/jee/jee-main
--   Physics 31 chapters, Chemistry 32, Mathematics 32 — including the chapters
--   that page marks "out of syllabus", whose PDFs still hold real PYQs.
--
-- Until now the app used its own vocabulary ("Atomic Structure", our one
-- "Kinematics" spanning three of their chapters), so a file named after the PDF
-- it came from was refused. `lib/syllabus.ts` now holds their names, and this
-- migration renames the rows that already exist.
--
-- "Kinematics" cannot be renamed to one chapter: it covers Motion in a Straight
-- Line (133), Motion in a Plane (103) and Vector Algebra (44). Those rows already
-- carry the source chapter in `concept`, because the files were imported per
-- chapter PDF, so the split is exact — no guessing.
--
-- Safe to run twice: every statement only touches the old name.

update public.questions
set chapter = 'Units & Measurements'
where subject = 'Physics' and chapter = 'Units and Measurements';

update public.questions
set chapter = concept
where subject = 'Physics'
  and chapter = 'Kinematics'
  and concept in ('Motion in a Straight Line', 'Motion in a Plane', 'Vector Algebra');

update public.questions
set chapter = 'Structure of Atom'
where subject = 'Chemistry' and chapter = 'Atomic Structure';

update public.questions
set chapter = 'Some Basic Concepts of Chemistry'
where subject = 'Chemistry' and chapter = 'Some Basic Concepts in Chemistry';

-- Anything still sitting on an old name would be invisible in the app (no
-- chapter to list it under). There should be none; this just fails loudly if a
-- future import left one behind.
do $$
begin
  if exists (
    select 1 from public.questions
    where (subject, chapter) in (
      ('Physics', 'Kinematics'),
      ('Physics', 'Units and Measurements'),
      ('Chemistry', 'Atomic Structure'),
      ('Chemistry', 'Some Basic Concepts in Chemistry')
    )
  ) then
    raise exception 'old chapter names survived the rename';
  end if;
end $$;
