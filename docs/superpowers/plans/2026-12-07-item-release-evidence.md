# Item release evidence

- Collect explicit item release date fields, independently of publication.
- Support Ballmac's exact current version and dated item changelog, Fancy UI's declared npm package/version, and Signoff UI's released version flag plus exact npm version and repository confirmation. No generic dependency or root-version inheritance.
- Exclude future dates, duplicate names, unsupported item types, and ambiguous declarations. Retain source pointers and date precision.
- Coalesce identical external evidence requests within each refresh, preserving separate item identity claims.
- Integrate through existing raw catalog collection before compaction and transactional evidence persistence. Verify live catalog coverage and existing recently-released view.

No new service, package, schema, or UI layout. Dates are documented publisher claims or exact external release records, not inferred original launch dates.
