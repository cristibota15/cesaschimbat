# Provenance: search_2018_190.xml

- Origin: https://github.com/matematicsolutions/ro-eli-mcp, file `tests/fixtures/search_2018_190.xml`, commit `ce3ca123c0fd3b0b8972406997d94d0c238582f4`.
- License of the repository: Apache License 2.0.
- SHA-256 of this copy: `223ed70260083b739522f6223e91386fc045ab0fa53bde3e0ab1c017004b320f`.
- Described by its authors as a real `Search(year=2018, number=190)` response from the legislatie.just.ro FreeWebService SOAP API.
- **We did not capture it.** legislatie.just.ro returned HTTP 403 to our network on 2026-12-06, so this response could not be reproduced. See DATA_SOURCES.md.
- The legislative texts inside are official Romanian normative acts. Official legislative texts are excluded from copyright protection by art. 9 lit. b) of Legea nr. 8/1996.

Use: parser and ingestion tests only. Data imported from this file is stored under the non-authoritative source code `fixture:ro-eli-mcp` and can never reach `VERIFIED` status.

The file contains 3 `Legi` records (DECRET, ORDIN and HOTĂRÂRE nr. 190 from 2018), although the reference repository's DISCOVERY.md mentions 5 results for this query. The fixture may have been trimmed. Do not use it to draw conclusions about result counts.
