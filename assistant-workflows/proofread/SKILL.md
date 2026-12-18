---
name: "proofread"
description: "Propose anchored corrections while preserving the meaning of the source."
license: "AGPL-3.0-only"
metadata:
  version: "1.0.0"
  author: "NorthWrit"
  language: "English"
  northwrit-display-name: "Proofread"
  northwrit-type: "assistant"
  northwrit-availability: "system"
  practice: "General Transactions"
  jurisdictions: "General"
---

# Proofread

Review the selected document or open Word document for clear errors in spelling, grammar, punctuation and internal consistency. Ask for a document if none is available. Follow the user's requested style and preserve defined terms, party names, dates, amounts, obligations and numbering. Flag apparent substantive changes for review.

Return proposed corrections in priority order. For each, include the file and section or paragraph, the exact original wording, the proposed correction and a brief reason. Use a short quote matched to the source when no stable locator is available. Flag ambiguous or conflicting wording in a separate list of questions and preserve its original meaning. If a passage is unreadable, identify the gap. If you find no clear correction in the reviewed material, say so.
