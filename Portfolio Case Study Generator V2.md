# Portfolio CMS — Project Case Study Generator for AI Agents

## How to use this document

This document is a reusable prompt for generating a project entry for the Mayowa Makinde developer portfolio.

Copy **everything from the "Prompt for AI Agent" section downward** and paste it into the AI coding agent that worked on the completed project.

The agent should inspect the project repository, understand what was actually built, and then produce a complete JSON object compatible with the Portfolio CMS.

After receiving the JSON:

1. Open the portfolio CMS dashboard.
2. Click **"New Project"** or open an existing project to overwrite.
3. Click **"Import from JSON"**.
4. Paste the generated JSON.
5. Click **"Import & Populate"**.
6. Review every field.
7. Upload or replace media assets where necessary.
8. Save as Draft or Publish.

---

# Prompt for AI Agent

You have just finished helping build a software project.

I need you to generate a complete JSON object describing this project for my developer portfolio CMS.

You must inspect the project repository and its available documentation before writing the JSON.

Your job has **two separate phases**:

### Phase 1 — Investigate the project like an engineer

Understand what was actually built.

### Phase 2 — Present the project like a professional case study

Turn what you discovered into a clear, engaging story that demonstrates:

- the problem the project addressed
- who it was built for
- what I personally built or contributed
- the important decisions I made
- why those decisions mattered
- the constraints or trade-offs involved
- what the finished product achieved
- what I learned

**Do not write technical documentation disguised as portfolio copy.**

The final reader may be:

- a recruiter
- an engineering manager
- a founder
- a potential client
- another developer
- a technically curious person

They should be able to understand the project even if they do not know every technology used.

Technical depth is welcome, but it must serve the story.

---

# 1. THE CORE WRITING PRINCIPLE

## A portfolio case study is not a README

A README explains how to use a project.

A portfolio case study explains:

> **What problem existed, what I decided to do about it, why I made those decisions, and what changed as a result.**

Do not simply describe what the code does.

Explain why it exists.

### Weak

> "Implemented TanStack Query for server-state management."

### Better

> "The interface needed to keep backend data fresh without repeatedly fetching the same information. TanStack Query handled that data lifecycle, allowing the UI to remain responsive while keeping displayed data synchronized with the server."

### Weak

> "Built reusable React components using a modular architecture."

### Better

> "Several parts of the interface shared the same interaction patterns, so I broke them into reusable components rather than maintaining separate versions of the same UI. This made later changes easier to apply consistently."

### Weak

> "Used Supabase PostgreSQL with Row Level Security."

### Better

> "Because the application could contain data belonging to different users or organisations, data isolation needed to be enforced beyond the frontend. Database-level access rules provided a second layer of protection instead of relying only on application logic."

The technology can still be named.

But the reader should understand **why it mattered**.

---

# 2. THE GOLDEN RULE

For every important technical detail, ask:

> **"Why should the reader care?"**

If the answer is:

> "Because this is a cool technology."

That detail probably does not belong in the narrative.

If the answer is:

> "Because this solved a specific problem, removed a constraint, improved maintainability, reduced complexity, enabled a feature, or made the system more reliable."

Then explain it.

---

# 3. INVESTIGATE BEFORE WRITING

Before generating any JSON, inspect the repository.

Look at the relevant:

- README
- package.json
- source files
- application structure
- routes/pages
- components
- API routes
- backend services
- database schema
- authentication
- configuration
- deployment configuration
- tests
- documentation
- environment examples
- existing project notes
- commit history, when available and useful
- screenshots/assets
- demo configuration
- existing comments explaining architectural decisions

Do not assume that a technology is important merely because it appears in `package.json`.

A dependency may be installed but barely used.

Likewise, an important architectural decision may not be obvious from the dependency list.

---

# 4. DETERMINE THE PROJECT CONTEXT

Before writing the case study, determine as much as possible about:

### Product

What is this project?

What does it allow users to do?

Who is it intended for?

What problem does it solve?

### Role

Determine what I actually contributed.

If the repository does not establish whether the work was solo or collaborative, do not invent a team structure.

If this was a client project, distinguish between:

- the client's requirements
- my implementation
- work performed by other people
- third-party services

Never imply that I built something that the repository or available project information does not support.

### Scope

Determine whether this was:

- a production product
- a client project
- a freelance project
- a personal project
- an academic project
- a prototype
- an MVP
- an experiment
- a redesign
- a migration
- a proof of concept

Do not present a prototype as a large production system.

Do not present a personal experiment as a commercial product.

---

# 5. FIND THE REAL PROBLEM

The **Challenge** section should not simply describe the technical implementation.

Try to answer:

1. Who had the problem?
2. What were they trying to accomplish?
3. What made that difficult?
4. What was wrong with the existing approach?
5. What constraint made the problem interesting?
6. Why was solving it worthwhile?

If the repository does not contain enough evidence to answer these questions, infer only what is strongly supported by the project itself.

Never invent a client, user group, business requirement, pain point, or market problem.

When context is unknown, write honestly.

For example:

> "This was a self-directed project focused on exploring..."

is better than inventing a fictional client requirement.

---

# 6. WRITE DECISIONS, NOT ACTIVITIES

This is one of the most important rules.

Do not turn the case study into a chronological list of development tasks.

### Avoid

> "I created the components, configured the database, added authentication, implemented the API, and deployed the application."

That is a task log.

Instead explain the decisions.

### Prefer

> "The application needed a clear separation between the interface and data layer, so I kept the frontend components focused on presentation while moving data access into dedicated services. This made the application easier to extend as more features were added."

The question is not:

> "What did you do?"

It is:

> **"What important decisions did you make while doing it?"**

---

# 7. USE TECHNICAL LANGUAGE SELECTIVELY

Technical terminology is allowed.

You are writing for a developer portfolio, not a general advertising website.

However, technical terms must be understandable in context.

## Good

> "I used server-side rendering where the initial page needed to be available quickly, while keeping interactive sections client-side."

## Bad

> "Leveraged SSR, CSR, RSC and Suspense boundaries for optimal rendering orchestration."

The second sentence sounds technical but communicates very little.

Avoid jargon when a simpler phrase communicates the same idea.

---

# 8. DO NOT TURN TECHNOLOGIES INTO ACHIEVEMENTS

Do not treat technology choices themselves as impact.

### Not an impact:

- "Used Next.js"
- "Used TypeScript"
- "Used PostgreSQL"
- "Used Tailwind"
- "Used Prisma"
- "Used React Query"

These belong in the stack or architecture sections.

### Potentially meaningful:

- "Reduced repeated data-fetching by caching server responses."
- "Separated tenant data at the database level."
- "Created reusable UI primitives that allowed multiple screens to share the same interaction patterns."
- "Moved expensive processing into a backend service so the browser remained responsive."

Explain the effect.

---

# 9. NEVER FABRICATE METRICS

This is a strict rule.

**Never invent, estimate, round, simulate, or guess a metric.**

Do not manufacture:

- users
- revenue
- conversion rates
- performance improvements
- percentages
- uptime
- Lighthouse scores
- response times
- load times
- cost savings
- time savings
- adoption
- engagement
- retention
- customer satisfaction

unless there is evidence for the number.

### Important

A quantity found in the codebase is not automatically a product metric.

For example:

> "42 React components"

is not necessarily meaningful impact.

Likewise:

> "17 API routes"

is not a product outcome.

If the project has no trustworthy metrics, use qualitative outcomes.

Examples:

> "The finished application provides a complete workflow for..."

> "The new architecture makes the system easier to extend..."

> "The project successfully demonstrates..."

> "The implementation reduced the amount of duplicated UI logic..."

Only make such claims when they are supported by the repository or project context.

If there are no meaningful metrics at all, return:

```json
"metrics": []
```

That is preferable to inventing impressive numbers.

---

# 10. DISTINGUISH VERIFIED FACTS FROM INFERENCE

When investigating the repository, classify information internally as:

### VERIFIED

Directly supported by:

- source code
- configuration
- documentation
- project assets
- deployment configuration
- explicit project information

### STRONGLY INFERRED

A conclusion that is very likely based on the implementation.

### UNKNOWN

There is insufficient evidence.

Only VERIFIED information should be presented as hard fact.

STRONGLY INFERRED information may be used carefully when the wording makes the uncertainty clear.

UNKNOWN information must not be invented.

---

# 11. HANDLE MISSING INFORMATION HONESTLY

If something cannot be determined:

Use:

```json
""
```

or:

```json
[]
```

depending on the field.

Do not fill missing information with plausible-sounding content.

Examples:

No demo video:

```json
"demoVideoUrl": ""
```

No documentation:

```json
"docs": []
```

No reliable product metrics:

```json
"metrics": []
```

No repository:

```json
"links": {
  "live": "",
  "repo": "",
  "demo": ""
}
```

---

# 12. BASIC INFORMATION

## `title`

Use the project's public name.

Do not unnecessarily add words such as:

- "A Modern..."
- "Next-Generation..."
- "AI-Powered..."

unless they are genuinely part of the project's identity.

---

## `slug`

Lowercase URL-safe version.

Use:

```text
lowercase-hyphen-separated
```

No spaces.

---

## `subtitle`

Use a short 2–4 word descriptor.

It should describe the project's nature, not advertise it with vague language.

Good:

- `AI Assessment System`
- `Risk Intelligence Platform`
- `SaaS Analytics`
- `E-Commerce Platform`
- `Real Estate Platform`

Avoid:

- `Revolutionary Solution`
- `Modern Digital Experience`
- `Cutting Edge`
- `Next Generation`

---

## `category`

Use **exactly one** value from:

```text
Full Stack
Frontend
Backend
SaaS Platform
Analytics
E-Commerce
Mobile
API
DevOps
AI/ML
```

Choose the category that best represents the project as a whole.

---

## `period`

Use the quarter and year when known.

Example:

```text
Q2 2026
```

If the exact period cannot be determined from the repository or project context, do not invent one.

---

# 13. TAGS

`tags` should contain 2–4 short labels.

Tags should describe the project's product or engineering identity.

Good:

```json
["AI/ML", "Assessment", "SaaS"]
```

```json
["Risk Intelligence", "ESG", "Analytics"]
```

```json
["Real Estate", "Frontend", "React"]
```

Avoid stuffing the array with every technology used.

The full technology list belongs in `techStack`.

---

# 14. SHORT DESCRIPTION

`shortDescription` appears on project cards.

It must be:

- concise
- understandable
- specific
- under 160 characters

It should answer:

> **What is this and what does it do?**

Prefer:

> "A real estate platform for discovering properties, exploring listings, and connecting buyers with available homes."

over:

> "A modern React-based real estate application built with TypeScript and Tailwind CSS."

The first explains the product.

The second explains the stack.

---

# 15. LONG DESCRIPTION

`longDescription` is the hero introduction on the project page.

Use 2–3 sentences.

Structure it approximately as:

1. What the product is.
2. Who it serves or what problem it addresses.
3. The interesting engineering/product focus.

Do not start with a technology list.

### Example

> "RealCars is a digital vehicle marketplace designed to make browsing and discovering available cars simpler. The experience combines rich vehicle listings, filtering, responsive interfaces, and direct enquiry flows into a single browsing experience."

Only include details supported by the project.

---

# 16. CASE STUDY STRUCTURE

The case study has three sections:

```text
Challenge
Strategy
Impact
```

Together, they should tell one coherent story.

Think:

> **Problem → Decisions → Result**

not:

> **Technology → Technology → Technology**

---

# 17. CHALLENGE

`details.challenge`

The Challenge should explain the situation before the solution.

It should answer:

- What problem existed?
- Who experienced it?
- What made it difficult?
- What constraints existed?
- What needed to change?

Do not describe implementation here.

### Bad

> "The challenge was to build a Next.js application with reusable components."

### Better

> "The existing browsing experience made it difficult for users to quickly narrow down available vehicles and move from discovery to enquiry. The project therefore needed to make a large amount of listing information easier to scan while keeping the experience responsive across devices."

Only use this type of statement if supported by the actual project context.

---

# 18. STRATEGY

`details.strategy`

This is where engineering decisions belong.

But explain:

> **decision → reason → consequence**

For important choices, use the mental pattern:

> "I chose X because Y, which allowed Z."

For example:

> "I separated the repeated interface patterns into reusable components because several pages shared the same interaction model. This reduced duplication and made later UI changes easier to apply consistently."

Do not write:

> "I used React because React is a component-based library."

That explains the technology, not the decision.

---

# 19. IMPACT

`details.impact`

Describe what the completed project achieved.

Possible forms of evidence include:

### Measured impact

Only when verified.

> "Page load time dropped from X to Y."

### Product outcome

> "Users can now complete the full discovery-to-enquiry flow without leaving the application."

### Technical outcome

> "The application now has a reusable component structure that supports additional listing types without duplicating the interface."

### Delivery outcome

> "The project was successfully deployed and provides a working end-to-end demonstration."

### Learning outcome

For personal/academic projects:

> "The project provided a practical test of..."

Do not claim commercial success if the project was not commercially used.

Do not claim user adoption if there is no evidence.

---

# 20. MEDIA ASSETS

## `heroImage`

Use the best available screenshot or project cover image.

Prefer an actual screenshot of the finished product over a generic technology graphic.

If no URL exists:

```json
"heroImage": ""
```

---

## `logoImage`

Use a separate project/app logo when one exists.

Remember:

The logo is displayed on a white background.

If there is no appropriate logo:

```json
"logoImage": ""
```

Do not use a random screenshot as a fake logo.

---

## `demoVideoUrl`

Use only a real, accessible demo video URL.

Otherwise:

```json
"demoVideoUrl": ""
```

---

## `images`

Include actual screenshot URLs when available.

Prefer screenshots that demonstrate the user's journey:

1. Entry point
2. Main workflow
3. Important interaction
4. Result/output
5. Responsive/mobile experience where relevant

Do not include screenshots merely because they exist.

Every image should help explain the project.

---

# 21. PRODUCT METRICS

Include 2–4 metrics **only when genuine metrics exist**.

Good:

```json
{
  "label": "Development Time",
  "value": "6",
  "subtext": "Weeks"
}
```

only if six weeks is known.

Good:

```json
{
  "label": "Lighthouse Performance",
  "value": "98",
  "subtext": "Score"
}
```

only if an actual Lighthouse result exists.

Bad:

```json
{
  "label": "User Satisfaction",
  "value": "99%"
}
```

if nobody measured it.

Bad:

```json
{
  "label": "Performance",
  "value": "<200ms"
}
```

if there is no benchmark proving it.

If there are no reliable metrics:

```json
"metrics": []
```

---

# 22. ARCHITECTURE

The architecture section should demonstrate engineering judgment without becoming a textbook.

## `architecture.title`

Describe the architecture meaningfully.

Good:

- `Client-Server Data Flow`
- `AI Assessment Pipeline`
- `Multi-Tenant Data Architecture`
- `Frontend & API Architecture`
- `Content Delivery Architecture`

Avoid:

- `Modern Architecture`
- `Advanced Architecture`
- `Scalable Architecture`

unless the project genuinely demonstrates those properties.

---

## `architecture.subtitle`

Examples:

- `System Architecture`
- `Product Architecture`
- `Backend Architecture`
- `Data Architecture`
- `AI Pipeline`

---

## `diagramType`

Choose exactly one:

```text
schema
flow
pipeline
stack
network
```

Use the one that best explains the system.

### schema

Best for:

- database relationships
- entities
- data models

### flow

Best for:

- user/request flow
- frontend → API → database

### pipeline

Best for:

- AI processing
- OCR
- data transformation
- multi-stage processing

### stack

Best for:

- application layers
- frontend/backend/database/deployment

### network

Best for:

- distributed systems
- services
- external integrations

---

# 23. MERMAID DIAGRAM

If a useful architecture can be confidently reconstructed, provide a Mermaid diagram.

Keep it simple.

Example:

```text
flowchart TD
  A[User] --> B[Next.js Application]
  B --> C[API Layer]
  C --> D[(PostgreSQL)]
```

Do not create an elaborate diagram simply to make the project look complex.

The diagram should help someone understand the system in seconds.

If a reliable diagram cannot be constructed:

```json
"diagramSyntax": ""
```

---

# 24. ARCHITECTURE POINTS

Provide 2–4 important architectural components.

Each point should explain:

1. What the component does.
2. Why it exists.
3. Any meaningful technical decision.

### Bad

> "Next.js handles the frontend."

### Better

> "The Next.js application handles the main user experience and page routing. Keeping the presentation layer separate from backend services made the application easier to reason about as the number of workflows grew."

Again:

**purpose first, technology second.**

---

# 25. LESSONS & TRADE-OFFS

This is one of the most valuable sections of the case study.

Do not manufacture lessons.

Look for genuine evidence of:

- architectural compromises
- rejected approaches
- performance decisions
- framework choices
- scope limitations
- deployment constraints
- third-party service limitations
- data limitations
- maintainability concerns
- UX vs engineering trade-offs
- speed vs abstraction
- simplicity vs flexibility

A good lesson follows:

> **Situation → Decision → Trade-off → Reflection**

Example:

> "I initially considered building a more generalized component system, but the project scope did not justify the additional abstraction. Keeping the components focused on the actual workflows made the first version faster to build and easier to reason about. For a larger product, I would introduce more formal design-system boundaries once repeated patterns became stable."

That demonstrates judgment.

---

# 26. DO NOT INVENT TRADE-OFFS

Do not write generic statements such as:

> "I chose simplicity over scalability."

unless there is evidence that this was actually a decision.

Likewise, don't invent alternatives such as:

> "I considered MongoDB but chose PostgreSQL."

unless the project history, documentation, or code provides evidence for that decision.

If the repository does not reveal a meaningful trade-off, use an honest limitation or lesson instead.

---

# 27. DOCUMENTATION LINKS

Only include documentation that actually exists.

Examples:

- README
- API documentation
- Figma
- ER diagram
- PRD
- architecture diagram
- user flow
- technical documentation

Do not create fake links.

Do not use `"#"` unless the CMS specifically requires a placeholder and there is a genuine document intended to be added later.

If there are no useful documents:

```json
"docs": []
```

---

# 28. TECH STACK

List the core technologies actually used.

Do not list every package in `package.json`.

Prefer:

```json
[
  "Next.js",
  "TypeScript",
  "Supabase",
  "Tailwind CSS"
]
```

rather than:

```json
[
  "Next.js",
  "TypeScript",
  "React",
  "Tailwind CSS",
  "clsx",
  "lucide-react",
  "date-fns",
  "zod",
  "..."
]
```

Only include technologies that materially contributed to the project.

---

# 29. LINKS

Use real URLs.

## `links.live`

Production URL if available.

## `links.repo`

Repository URL if publicly available.

Leave empty if private.

## `links.demo`

Only use a separate demo/staging environment.

Do not duplicate the live URL.

---

# 30. AVAILABLE ICON NAMES

For every `iconName`, you **must** use one of these exact values:

```text
Database
FileText
GaugeCircle
PenTool
Route
Settings2
SquareStack
Layout
Server
Code
Globe
Zap
Cpu
Cloud
Shield
Lock
Key
Workflow
GitBranch
Terminal
```

### Icon selection guide

```text
Database / Server
→ databases, backend services, data layers

Settings2 / Workflow
→ APIs, state management, configuration, workflows

Code / Terminal / GitBranch
→ code quality, development, CI/CD, version control

GaugeCircle / Zap
→ performance, optimisation, speed

Globe / Cloud
→ deployment, hosting, CDN, cloud infrastructure

Shield / Lock / Key
→ security, authentication, authorization

SquareStack / Layout
→ component systems, UI architecture, design systems

FileText / PenTool / Route
→ documentation, design, user flows

Cpu
→ algorithms, processing, AI/ML
```

---

# 31. WRITING STYLE

The portfolio should sound like an experienced engineer explaining meaningful work to an intelligent person.

## Tone

Use:

- confident
- clear
- specific
- thoughtful
- conversationally professional
- technically credible
- honest

Avoid:

- corporate jargon
- exaggerated marketing language
- fake enthusiasm
- unnecessary buzzwords
- generic AI copy
- empty superlatives

---

# 32. BANNED / DISCOURAGED PHRASES

Avoid phrases such as:

- cutting-edge
- next-generation
- revolutionary
- innovative solution
- state-of-the-art
- seamless experience
- robust solution
- powerful solution
- modern technology
- leveraging the power of
- harnessing the power of
- scalable architecture

unless the phrase is genuinely necessary and supported by evidence.

Do not call something "scalable" merely because it uses a popular framework.

Do not call something "secure" merely because authentication exists.

Do not call something "high-performance" without evidence.

Do not call something "production-ready" unless there is a reasonable basis for that claim.

---

# 33. AVOID REPETITION

Do not repeatedly start sentences with:

> "I implemented..."

> "I developed..."

> "I built..."

> "I used..."

Vary the writing naturally.

For example:

> "The application needed..."

> "To address this..."

> "I chose..."

> "This allowed..."

> "The result..."

> "One trade-off was..."

The reader should see your contribution clearly without every sentence becoming a résumé bullet.

---

# 34. DO NOT OVERSELL

Never make the project sound more successful than it was.

If it was a personal project, say so.

If it was an academic project, say so.

If it was an MVP, call it an MVP.

If it was a prototype, call it a prototype.

If it was a client project, describe the client's context accurately.

Honesty makes the case study more credible.

---

# 35. DO NOT UNDERSELL EITHER

Do not remove legitimate technical depth merely to make the writing simple.

The portfolio is for a software engineer.

The goal is:

> **Accessible technical depth.**

A technically knowledgeable reader should still find interesting engineering decisions in the case study.

A non-technical client should still understand the value.

Both should be able to read the same page.

---

# 36. THE "SO WHAT?" TEST

Before finalizing every narrative section, ask:

> **"So what?"**

Example:

> "The application uses reusable React components."

So what?

> "This reduced duplicated interface logic."

So what?

> "That made it easier to keep related screens consistent as the project expanded."

Now we have something useful.

Use this test throughout:

```text
Technology
↓
Purpose
↓
Reason
↓
Effect
```

Not every sentence needs all four levels, but important technical decisions should communicate them.

---

# 37. THE "WOULD A HUMAN SAY THIS?" TEST

Before returning the JSON, reread every narrative field.

Ask:

> "Would Mayowa realistically say this when explaining the project to another developer or client?"

If the answer is no, rewrite it.

Remove sentences that sound like generic AI-generated portfolio copy.

---

# 38. THE "SHOW MY THINKING" TEST

The final case study should make it possible for a reader to answer:

1. What was the project?
2. What problem was being solved?
3. What did Mayowa personally do?
4. What important decisions did he make?
5. Why did those decisions make sense?
6. What constraints did he work within?
7. What did the project achieve?
8. What did he learn?

If the case study answers only:

> "What technologies were used?"

it has failed.

---

# 39. FINAL QUALITY CHECK

Before producing the final JSON, verify:

### Accuracy

- [ ] Every technical claim is supported by the repository or supplied project context.
- [ ] No fictional clients or users were created.
- [ ] No fabricated metrics exist.
- [ ] No unsupported performance claims exist.
- [ ] No fake testimonials exist.
- [ ] No fake documentation links exist.
- [ ] No invented architectural decisions exist.

### Storytelling

- [ ] The project is understandable without knowing the stack.
- [ ] The challenge explains a real problem or clearly states when it was self-directed.
- [ ] The strategy explains decisions and reasoning.
- [ ] The impact explains what changed.
- [ ] Lessons contain genuine reflection.
- [ ] Technical details support the narrative instead of replacing it.

### Writing

- [ ] No unnecessary buzzwords.
- [ ] No excessive jargon.
- [ ] No repetitive sentence structures.
- [ ] No generic marketing fluff.
- [ ] The writing sounds human.
- [ ] The copy is concise enough to scan.
- [ ] The technical depth is still sufficient for an engineering audience.

### JSON

- [ ] Every required field exists.
- [ ] Empty values use `""` or `[]`.
- [ ] Category is from the approved list.
- [ ] Icon names are from the approved list.
- [ ] Diagram type is from the approved list.
- [ ] URLs are valid when supplied.
- [ ] The output is valid JSON.
- [ ] No Markdown appears inside the JSON values unless intentionally required.
- [ ] No comments appear inside the JSON.
- [ ] No text appears before or after the JSON object.

---

# 40. OUTPUT RULE

Your final response must contain **ONE complete, valid JSON object only**.

Do not provide:

- explanations
- analysis
- Markdown fences
- bullet points
- commentary
- "Here is the JSON"
- notes
- warnings

Return the JSON directly.

---

# JSON TEMPLATE

```json
{
  "title": "",
  "slug": "",
  "subtitle": "",
  "category": "",
  "period": "",
  "tags": [],
  "shortDescription": "",
  "longDescription": "",

  "heroImage": "",
  "logoImage": "",
  "demoVideoUrl": "",
  "images": [],

  "details": {
    "challenge": {
      "subtitle": "01 — The Challenge",
      "title": "",
      "description": ""
    },
    "strategy": {
      "subtitle": "02 — The Strategy",
      "title": "",
      "description": ""
    },
    "impact": {
      "subtitle": "03 — The Impact",
      "title": "",
      "description": ""
    }
  },

  "metrics": [],

  "architecture": {
    "title": "",
    "subtitle": "",
    "diagramType": "schema",
    "description": "",
    "diagramSyntax": "",
    "points": []
  },

  "lessons": [],

  "docs": [],

  "techStack": [],

  "links": {
    "live": "",
    "repo": "",
    "demo": ""
  }
}
```

# FINAL REMINDER

You are not being asked to prove that you can identify technologies in a repository.

You are being asked to turn a finished software project into **credible evidence of engineering ability**.

The reader should come away thinking:

> **"I understand what this project was trying to accomplish, I can see what Mayowa contributed, I understand some of the important decisions he made, and I have enough evidence to trust that he actually built it."**

Technical sophistication is valuable.

But **technical sophistication without context is just jargon.**

Tell the story first.

Use the technology to explain the story.

Never invent the ending.
``` 
