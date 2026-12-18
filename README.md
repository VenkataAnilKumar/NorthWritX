# NorthWrit workflow catalog

This catalog supplies NorthWrit's five built-in workflows for reviewing and drafting from documents the user provides. The instructions and tabular columns are original NorthWrit content.

| Workflow | Inputs | Output |
| --- | --- | --- |
| Proofread | Selected document and any requested style | Anchored corrections and a separate list of questions |
| Compare Documents | A baseline document and a comparison document | A source-linked account of substantive changes |
| Extract Key Terms | A selected agreement and any related documents | Terms with their conditions, sources and evidence gaps |
| Draft From Template | A selected template and drafting instructions | A draft with placeholders plus a short list of open items |
| Commercial Agreement Review | One agreement per row | A six-column inventory of cited terms and issues for review |

Configure the release job with this repository and a specific catalog commit. The job validates the archive and replaces the active catalog in one database transaction. Default installation preserves the user's existing workflow copies.

The catalog contains workflow instructions and a table schema. Users supply the documents and facts for each run. The workflows surface gaps and support legal review of the resulting work product.
