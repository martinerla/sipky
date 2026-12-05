# Na terč · Šipky s kamerou

Prototyp pro domácí trénink na klasickém sisalovém terči. Sám najde střed, barevné prstence a hranice výsečí, stačí označit pole 20. Porovná záběr před hodem a po něm, navrhne polohu hrotu, přepočítá ji na body a po potvrzení ji přičte k celkovému skóre. Kamera, rozpoznávání i skóre běží přímo v telefonu. Aplikace nepoužívá databázi ani neposílá snímky na hosting.

## Nahrání na GitHub Pages

1. Na GitHubu vytvoř nový veřejný repozitář, například `sipky`, a nahraj do kořene **obsah** této složky. Soubor `index.html` musí být vedle `app.js`, nikoli uvnitř další složky.
2. V repozitáři otevři **Settings → Pages** a nastav **Source → Deploy from a branch**, větev **main** a složku **/(root)**. Klikni na **Save**.
3. Na stejné stránce po zveřejnění najdeš odkaz. Otevři ho na Androidu v Chromu přes **HTTPS**.

Přesný postup je v [nápovědě GitHubu](https://docs.github.com/en/pages/getting-started-with-github-pages/configuring-a-publishing-source-for-your-github-pages-site). Soubory nepotřebují sestavení ani instalaci balíčků. Pokud chceš aplikaci jen pro sebe, počítej s tím, že zveřejněnou stránku na GitHub Pages může otevřít i kdokoli s odkazem.

## První zkouška u terče

1. Upevni telefon trochu ze strany, mimo dráhu hodů, a dobře osviť terč. V aplikaci stiskni **Zapnout kameru** a povol přístup. Skenování se spustí automaticky. V záběru musí být střed i celý vnější červený a zelený prstenec. Část číselníku může být mimo záběr.
2. Jakmile aplikace terč najde, klepni doprostřed širokého vnějšího pole přímo pod číslem **20**. Aplikace srovná záběr pořízený ze strany a doplní ostatní čísla podle rozložení klasického terče. Pokud prstence nebo čísla nesedí, zkontroluj záběr a zvol **Skenovat znovu**.
3. Stiskni **Připravit hod**, počkej na výzvu a hoď **jednu** šipku. Po ustálení obrazu aplikace zkusí zásah najít. Pokud se návrh neobjeví, použij **Vyhodnotit teď**.
4. Porovnej značku se skutečným hrotem. Klepnutím ji můžeš opravit. Pak stiskni **Zapsat body**, případně použij **Mimo / odraz**. Před další šipkou znovu stiskni **Připravit hod**. Přední šipky můžeš vytáhnout před přípravou dalšího snímku.

Bez kamery funguje **Vyzkoušet ukázku**. Zpracovává kreslený terč stejným rozpoznáváním jako kamera. Ukázka má vlastní skóre.

## Záznamy pro ladění

1. Před hodem zapni **Testovací záznamy → Ukládat hody z kamery**.
2. Když návrh sedí, klepni na **Sedí · zapsat body**. Při chybě klepni na skutečný hrot nebo vyber **Opravit skóre**, zadej pole či počet bodů a nakonec klepni na **Zapsat opravu**. Pokud aplikace hrot nenajde, pomůže **Vyhodnotit teď** a **Zadat skóre**.
3. Klepni na **Stáhnout záznamy (.zip)** a pošli soubor k analýze. Obsahuje dvojici snímků každého uloženého hodu a soubor `zaznamy.json` s odhadem aplikace a ručně potvrzeným výsledkem. Klepnutí na skutečný hrot navíc zaznamená jeho polohu v obrazu.

Záznamy se ukládají do prohlížeče. V sekci **Odeslat na GitHub** je můžeš ručně odeslat do soukromého repozitáře `martinerla/sipky-testy`. Pro přímé odeslání použij **jemně omezený osobní klíč** (fine-grained token) pouze pro `sipky-testy` s oprávněním **Contents: Read and write**. Klíč se zadává na otevřené stránce a aplikace ho neukládá. Bez klíče stáhni ZIP a nahraj ho do stejného repozitáře přes nabídku **Nahrát stažený ZIP přes GitHub**.

Potvrzené přenosy aplikace eviduje, aby příště odeslala jen nové hody. **Vrátit poslední hod** nebo **Smazat záznamy** pracují s místními záznamy. Již odeslané soubory spravuješ přímo v soukromém repozitáři.

Prototyp počítá součet potvrzených hodů v aktuální relaci. Při menším pohybu kamery zkusí srovnat oba záběry podle drátků a dalších detailů. Pokud srovnání nedokáže ověřit, výsledek nepřiřadí a požádá o nové zaměření. U černé špičky aplikace sleduje osu šipky a porovnává špičku s okolním stínem. Pevný držák, rovnoměrné světlo a vždy jedna šipka mezi záběry zlepšují přesnost. Pokud hrot splývá s černým polem nebo se schovává za jinou šipkou, zkontroluj návrh před potvrzením.

Rozměry bodovacích kruhů vycházejí z [pravidel World Darts Federation](https://site.dartswdf.com/wp-content/uploads/2020/05/2018-02-28_WDF_Playing_and_Tournament_Rules_rev20.pdf#page=6).
