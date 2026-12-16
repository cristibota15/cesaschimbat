# Designer A — wordmark tipografic

## A1 — Cratima ca semn de revizie (`a1.svg`, `a1-icon.svg`)
- Idee: "Ce s-a schimbat" culegere serif, cratima din "s-a" înlocuită de o bară roșie #7d2321, plină, ca semnul de modificare de pe un text consolidat; sub o linie fină, rândul de sistem „CODUL FISCAL · NORME · PROCEDURĂ — LA ZI”. Iconița: „C” + bara roșie.
- De ce merge pentru contabili: e cea mai sobră variantă, arată ca un titlu editorial; un singur detaliu de culoare, ușor de reținut și de pus lângă textul de lege fără să-l concureze.
- Punct slab: detaliul e discret, poate fi citit ca o simplă cratimă colorată; iconița „C–” e corectă, dar nu foarte distinctivă în bara de tab-uri.

## A2 — Inserție în diff (`a2.svg`, `a2-icon.svg`)
- Idee: „Ce s-a” cu cerneală, „schimbat” pe fundalul verde de inserție (#d9eed9 / #164d26), subliniat ca în track changes, cu bara roșie de modificare în margine. Iconița: un rând șters (roșu, tăiat) deasupra unui rând inserat (verde) și bara de margine, pe fond închis.
- De ce merge pentru contabili: refolosește exact limbajul vizual al site-ului (vechi vs. nou), deci logo-ul explică produsul în o secundă.
- Punct slab: verdele domină și poate părea „aplicație”; pe fonduri închise sau monocrom (fax, ștampilă, print alb-negru) fundalul verde se pierde. Iconița e abstractă (două benzi), poate semăna cu o iconiță de listă.

## A3 — Semnul de inserție al corectorului (`a3.svg`, `a3-icon.svg`)
- Idee: pe rând scrie „Ce schimbat”, iar „s-a” e adăugat deasupra, cu italic roșu, deasupra unui semn de inserție (‸) desenat ca în corectura de șpalt; citit împreună: „Ce s-a schimbat”. Iconița: rândul întrerupt cu semnul de inserție roșu.
- De ce merge pentru contabili: trimite la gestul concret de a modifica un text oficial („se introduce…”), fără clișee juridice; are cea mai multă personalitate dintre cele trei.
- Punct slab: se citește mai încet decât A1 (ochiul vede întâi „Ce schimbat”); necesită spațiu vertical, deci la dimensiuni mici „s-a” devine prea mic — sub ~140 px lățime trebuie folosită iconița. Iconița seamănă puțin cu un „A”/un compas la 16 px.

Note tehnice: toate fișierele sunt SVG scris de mână, fără fonturi încorporate (stiva Charter / Iowan Old Style / Georgia); lățimile textului sunt fixate cu `textLength` ca bara/fundalul să rămână aliniate indiferent de fontul disponibil. Pentru producție, textul trebuie convertit în contururi (paths) din fontul ales.
