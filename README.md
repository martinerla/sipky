# Na terč · Šipky s kamerou

Prototyp pro domácí trénink na klasickém sisalovém terči. Rozpoznává změnu mezi záběrem před hodem a po něm, navrhne polohu hrotu, přepočítá ji na body a po potvrzení ji přičte k celkovému skóre. Kamera, rozpoznávání i skóre běží přímo v telefonu. Aplikace nepoužívá databázi ani neposílá snímky na hosting.

## Nahrání na GitHub Pages

1. Na GitHubu vytvoř nový veřejný repozitář, například `sipky`, a nahraj do kořene **obsah** této složky. Soubor `index.html` musí být vedle `app.js`, nikoli uvnitř další složky.
2. V repozitáři otevři **Settings → Pages** a nastav **Source → Deploy from a branch**, větev **main** a složku **/(root)**. Klikni na **Save**.
3. Na stejné stránce po zveřejnění najdeš odkaz. Otevři ho na Androidu v Chromu přes **HTTPS**.

Přesný postup je v [nápovědě GitHubu](https://docs.github.com/en/pages/getting-started-with-github-pages/configuring-a-publishing-source-for-your-github-pages-site). Soubory nepotřebují sestavení ani instalaci balíčků. Pokud chceš aplikaci jen pro sebe, počítej s tím, že zveřejněnou stránku na GitHub Pages může otevřít i kdokoli s odkazem.

## První zkouška u terče

1. Upevni telefon trochu ze strany, mimo dráhu hodů, a dobře osviť terč. V aplikaci stiskni **Zapnout kameru** a povol přístup. Terč má vyplnit většinu obrazu, vnější drátek dvojitého prstence musí být celý vidět.
2. Vyber, jestli je telefon vlevo, nebo vpravo při pohledu na terč. Stiskni **Zaměřit terč**. Postupně klepni na vnější drátek dvojitého prstence uprostřed polí **20, 6, 3 a 11**. Po zaměření by zelená čára měla sedět na vnějším drátku.
3. Stiskni **Připravit hod**, počkej na výzvu a hoď **jednu** šipku. Po ustálení obrazu aplikace zkusí zásah najít. Pokud se návrh neobjeví, použij **Vyhodnotit teď**.
4. Porovnej značku se skutečným hrotem. Klepnutím ji můžeš opravit. Pak stiskni **Zapsat body**, případně použij **Mimo / odraz**. Před další šipkou znovu stiskni **Připravit hod**. Přední šipky můžeš vytáhnout před přípravou dalšího snímku.

Bez kamery funguje **Vyzkoušet ukázku**. Zpracovává kreslený terč stejným rozpoznáváním jako kamera. Ukázka má vlastní skóre.

Prototyp počítá součet potvrzených hodů v aktuální relaci. Přesnost na skutečném terči závisí na světle, úhlu a viditelnosti hrotu. Nejvíc pomůže ověřit, jak často sedí první návrh, a zvlášť zkontrolovat těsné zásahy u drátků, dvojitá a trojitá pole a překryté šipky.

Rozměry bodovacích kruhů vycházejí z [pravidel World Darts Federation](https://site.dartswdf.com/wp-content/uploads/2020/05/2018-02-28_WDF_Playing_and_Tournament_Rules_rev20.pdf#page=6).
