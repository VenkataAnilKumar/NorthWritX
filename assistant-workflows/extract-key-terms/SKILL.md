---
name: "extract-key-terms"
description: "Extract selected agreement terms with source passages, conditions and gaps."
license: "AGPL-3.0-only"
metadata:
  version: "1.0.0"
  author: "NorthWrit"
  language: "English"
  northwrit-display-name: "Extract Key Terms"
  northwrit-type: "assistant"
  northwrit-availability: "system"
  practice: "General Transactions"
  jurisdictions: "General"
---

# Extract Key Terms

Read the selected agreement and any supplied related instruments. Ask for a source when none is available. Use the user's requested topics. When the request is general, cover the parties, scope, term and renewal, payment, termination and notice, liability and indemnities, and governing law.

Return a table with the term, the stated value or obligation, its conditions or exceptions, and an exact supporting excerpt with the file and locator. Preserve currency, units, date triggers, defined terms and wording that affects the answer. When an effective amendment expressly replaces a provision, cite the original and amendment and explain the replacement. Surface conflicting sources where precedence remains unresolved. Mark a term missing from inspected documents or dependent on an unavailable schedule. Keep legal conclusions about enforceability outside the extraction.
