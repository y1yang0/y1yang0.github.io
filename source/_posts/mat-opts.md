---
layout: post
title:  "Eclipse MAT Optimizations"
date:   2026-12-24
categories: [Performance]
---

<style>
.mat-table { margin:.75rem 0 1.5rem; overflow-x:auto; }
.prose-shiro .mat-table > :is(table,.table-frame) { margin:0; }
.prose-shiro .mat-table :is(th,td) { padding:.55rem .7rem; line-height:1.4; }
.mat-table :is(th,td):first-child,.mat-prs td:last-child { white-space:nowrap; }
.mat-trend { box-sizing:border-box; width:100%; margin:0 0 1.5rem; border:1px solid var(--line); border-radius:12px; background:var(--surface); font:.84rem/1.4 var(--sans); font-variant-numeric:tabular-nums; }
.mat-trend :is(figcaption,.mat-chart-note) { display:flex; flex-wrap:wrap; align-items:center; justify-content:space-between; gap:.35rem .9rem; padding:.7rem clamp(.75rem,3vw,1.2rem); color:var(--muted); }
.mat-trend figcaption { border-bottom:1px solid var(--line); }
.mat-trend figcaption strong { color:var(--ink); font:600 1.15rem/1.25 var(--editorial); }
.mat-trend figcaption span { color:var(--secondary); }
.mat-trend .mat-chart-note { border-top:1px solid var(--line); font-size:.78rem; }
.mat-plot svg { display:block; width:100%; height:auto; margin-block:.75rem .15rem; }
@media (max-width:540px) {
    .mat-plot svg text { font-size:17px !important; }
}
</style>

## First-Open Performance

<figure class="mat-trend">
<figcaption><strong>Mean first-open time</strong><span>Seconds · Lower is better</span></figcaption>
{% mat_performance %}
{
  "pullRequests": [224, 228, 231, 233, 235, 236],
  "series": [
    { "size": "6 GB",  "axis": [55, 70, 5],    "times": [66.49, 64.63, 63.27, null, 62.68, 59.31] },
    { "size": "12 GB", "axis": [50, 70, 10],   "times": [60.20, 58.10, 56.56, null, 53.86, 59.15] },
    { "size": "31 GB", "axis": [700, 850, 50], "times": [796.81, 745.71, 740.22, 725.91, 712.09, 736.23] }
  ]
}
{% endmat_performance %}
<div class="mat-chart-note">Independent A/B runs; not cumulative. Dashed lines indicate no published timing for the final revision.</div>
</figure>

## Pull Requests

<div class="mat-table mat-prs">

| PR | Title | Status |
| --- | --- | --- |
| [#221](https://github.com/eclipse-mat/mat/pull/221) | Batch bit reads and writes in BitInputStream/BitOutputStream | Merged |
| [#224](https://github.com/eclipse-mat/mat/pull/224) | Stop predecessor scanning when the semidominator reaches the virtual root | Merged |
| [#228](https://github.com/eclipse-mat/mat/pull/228) | Use a constant divisor for default-size int index pages | Merged |
| [#231](https://github.com/eclipse-mat/mat/pull/231) | Skip unused primitive values in HPROF instance parsing | Merged |
| [#233](https://github.com/eclipse-mat/mat/pull/233) | Use direct page cache slots for int indexes | Merged |
| [#234](https://github.com/eclipse-mat/mat/pull/234) | Fix truncated long indexes at exact page boundaries | Merged |
| [#235](https://github.com/eclipse-mat/mat/pull/235) | Use 64-bit zero counting for compressed long arrays | Merged |
| [#236](https://github.com/eclipse-mat/mat/pull/236) | Avoid hash lookups for common array sizes | Merged |

</div>
