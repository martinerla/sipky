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

Prototyp počítá součet potvrzených hodů v aktuální relaci. Při menším pohybu kamery zkusí srovnat oba záběry podle drátků a dalších detailů. Pokud srovnání nedokáže ověřit, výsledek nepřiřadí a požádá o nové zaměření. U černé špičky aplikace sleduje osu šipky a porovnává špičku s okolním stínem. Pevný držák, rovnoměrné světlo a vždy jedna šipka mezi záběry zlepšují přesnost. Pokud hrot splývá s černým polem nebo se schovává za jinou šipkou, zkontroluj návrh před potvrzením.

Rozměry bodovacích kruhů vycházejí z [pravidel World Darts Federation](https://site.dartswdf.com/wp-content/uploads/2020/05/2018-02-28_WDF_Playing_and_Tournament_Rules_rev20.pdf#page=6).
