Guard the rendered output, and tidy the review card

- New `npm run test:render` pushes real question/solution text through the
  actual MathText component and inspects the HTML: no KaTeX parse error, no
  raw \begin{, no stray backtick, asterisk or dollar sign, no broken image,
  emphasis kept. Covers the italic+backtick sentence, the undelimited aligned
  block, unicode maths and mixed inline/display formulae.
- `npm test` = typecheck + engine tests + render tests, documented in README
  and the go-live sheet.
- The solution vote route's header described the pre-draft era; it now
  explains that the generator stores the text and voting is a one-shot tally.
- The review card printed the chapter twice (badge and line); the line now
  carries only the concept.
