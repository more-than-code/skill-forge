# The family Site header

The one header every product Site in the owner's family uses (doctrine 12). It is exact
on purpose: two Sites built from it, by different sessions, show the same entries in the
same order with the same behaviour, and differ only in the product's name, mark, page
links and colours. Everything below the header stays each product's own (doctrine 5).

When a rule here does not fit a product, do not improvise: ask the owner, and write the
exception and its reason in the site repo's doc beside the header record (section 5).

## 1. Entries, in order

One row, left to right. Nothing else goes in the header: no search box, no second button,
no announcement bar, no language or theme switch unless the owner asks for one.

| # | Entry | What it is | Rules |
|---|---|---|---|
| 1 | Brand | The product's mark and its name as text, one link to `/` | The name is the product a visitor signs up for, as the owner writes it (doctrine 11). The mark is an `<img alt="">` (the text names the link). The link's accessible name is the full name at every width |
| 2 | Page links | 1 to 5 text links to the Site's own pages or sections | In section-ranking-table order: the top-ranked path first. When the Site has a Docs page (SKILL.md section 5b), one of them is `Docs`, placed by the rank of the setup path; it is not a landing-page section, so it has no table row of its own. No redundant entry: leave out a link whose content another entry already holds. Setup, connect and how-it-is-built pages are sections of Docs, linked from the landing page's text; search lives on the page that lists things, not in a page of its own. Plain labels of one or two words, sentence case. No icons |
| 3 | GitHub | The GitHub mark followed by the visible text `GitHub`, linking to the main product repo | Mark 20 to 24 px, `aria-hidden="true"`, before the text. Accessible name `<open-source part> on GitHub` (it contains the visible word, WCAG 2.5.3). Never text alone; icon alone only in the narrow-row range of section 2. The site's own repo goes in the footer, never here |
| 4 | Sign in | The header's only button, to the product's sign-in page | Only when the product has a sign-in. The Site's primary button style. Label `Sign in` |
| 5 | Menu | The phone menu toggle, labelled `Menu` | At or below the phone boundary only (section 2) |

The brand sits at the left edge; entries 2 to 5 form one group at the right edge, in the
order above. The row is 64 px tall, plus a 1 px bottom hairline (65 px measured); every entry is at least 44 px tall, and at least
44 px wide where it shows only an icon (the GitHub mark with its word hidden).

Gated entries (Sign in behind a build flag until the console is live) are left out, not
greyed out; the remaining entries keep their order.

## 2. Widths

The phone boundary is 640 px, the same one the rest of the Site uses (phone-usability
RULES.md section 1). One boundary for the header; the only other width rule is the short
name below.

**Above 640 px:** all entries 1 to 4 in one row. The row never wraps and never scrolls
sideways at any width from 641 px up. Just above the phone boundary the row may lack
room; the fixes, in this order, each only across the width range where it is needed:

1. Hide the word `GitHub` in the row; the mark stays, and the accessible name is
   unchanged.
2. Show the short name (below) in place of the full name.
3. Tighter gaps, shorter link labels, then fewer page links in the row (the
   lowest-ranked move to the footer, with the owner's OK).

Never a second header row. Each range used goes in the header record (section 5); from
the end of the widest range up, the full name and the word `GitHub` both show.

**At or below 640 px:** one row of three entries: brand, Sign in, Menu. The page links and
the GitHub entry move into the menu, in the same order as the wide row, with GitHub as
the menu's last item and still mark plus `GitHub` text. The header stays at the top while
the page scrolls (`position: sticky`). The menu is a `<details>` disclosure, so it works
with no script; it opens as a panel under the header row, full width, each item at least
44 px tall.

**Short name:** the full name shows wherever it fits: on phones, on at most two lines
beside Sign in and Menu, down to 320 px; above 640 px, on the one row. Only where it
does not fit, the site uses one short name, approved by the owner, across the width
ranges written in the header record (for example `SKF Cloud` below 360 px and from 641
to 699 px). The link's accessible name stays the full name.

## 3. Reference markup

Adapt the classes to the Site's framework and tokens; keep the structure, order, labels
and attributes.

```html
<header>
  <nav aria-label="Main">
    <a class="brand" href="/" aria-label="Product Name">
      <img src="/mark.svg" alt="" width="28" height="28">
      <span class="full">Product Name</span>
      <span class="short">Short Name</span>   <!-- only with an approved short name -->
    </a>
    <div class="links">
      <a class="wide-only" href="/first">First</a>      <!-- page links, ranking order -->
      <a class="wide-only" href="/second">Second</a>
      <a class="github wide-only" href="https://github.com/org/repo"
         aria-label="Open Part on GitHub"><svg aria-hidden="true" focusable="false">…</svg> GitHub</a>
      <a class="button primary" href="https://console.example.com/">Sign in</a>
      <details class="menu">                              <!-- shown at or below 640 px -->
        <summary>Menu</summary>
        <ul role="list">
          <li><a href="/first">First</a></li>
          <li><a href="/second">Second</a></li>
          <li><a class="github" href="https://github.com/org/repo"
                 aria-label="Open Part on GitHub"><svg aria-hidden="true" focusable="false">…</svg> GitHub</a></li>
        </ul>
      </details>
    </div>
  </nav>
</header>
```

The GitHub mark is Octicons `mark-github` (MIT, Copyright GitHub Inc.), inlined, with
its licence noted beside it; it takes the link's text colour (`fill="currentColor"`).

## 4. Guard test

The site repo's build guard checks the built header on every page (404 included), so a
later change cannot drift from this file:

- The brand link goes to `/`, its accessible name is the product's full name, and its
  text contains that name.
- The header holds, in this order: brand, the page links listed in the site repo's
  header record, the GitHub link, Sign in (when gated on), and the menu.
- The GitHub link's `href` is the main product repo, it contains an `aria-hidden` SVG and
  the text `GitHub` (in the row and in the menu), and its accessible name ends in
  `on GitHub`.
- Exactly one element with the button class in the header.
- The menu lists the same page links in the same order, then the GitHub link.

And at the visual check (section 7 of SKILL.md), measured in a browser on the home page
and one inner page:

- At 1280, 1024, 800 and 641 px, and at each edge of the ranges in the header record:
  the header is one row (65 px measured: the 64 px row and its hairline) and `scrollWidth` equals
  the viewport width. The word `GitHub` and the full name are visible at every width
  outside the record's ranges. Where the word is hidden, the GitHub link's box is at
  least 44 x 44 px.
- At 640, 390, 360 and 320 px: brand, Sign in and Menu in one row; the opened menu shows
  every page link and GitHub (mark and text); every tap target at least 44 px; no
  sideways scroll.

## 5. The header record in the site repo

Each site repo's doc (beside the section ranking table) keeps a short header record, so
the guard test and every review read the same facts:

| Field | Example |
|---|---|
| Product name (brand) | Skill Forge Cloud |
| Short name, and its width ranges | SKF Cloud, below 360 px and 641-699 px |
| `GitHub` word hidden in the row | 641-739 px |
| Open-source part (GitHub label) | Skill Forge |
| Main product repo | `https://github.com/more-than-code/skill-forge` |
| Page links, in order | Skills, Docs |
| Sign in | `https://console.skillforgecloud.com/`, behind `CONSOLE_LIVE` |
| Exceptions to HEADER.md | none |

A change to the header changes this record in the same PR, with the owner's OK for a new
or removed page link.
