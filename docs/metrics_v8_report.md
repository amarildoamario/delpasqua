# Revisione Metrics V8 · 29 novembre 2026

## Esito della verifica sui dati

I checkout ecommerce delle 13:39, 13:43 e 13:49, ora italiana, appartengono allo stesso visitatore anonimo. Gli eventi di ritorno da Stripe sono associati allo stesso `cartId`. Nella stessa sessione risultano 11 unità di olio al tartufo e 2 latte EVO da 5 L aggiunte. L’identificativo del visitatore era classificato come commerciale e assente dall’elenco delle esclusioni precedenti. Il motivo per cui su quel browser è comparso un identificativo diverso dallo storico delle esclusioni resta indeterminato.

La tabella confronta due elaborazioni V8 dell’intervallo 8–29 novembre, effettuate su dati di produzione in sola lettura. La seconda elaborazione riclassifica in memoria i 337 record e i tre checkout collegati al visitatore.

| Indicatore | Prima | Dopo, simulato |
| --- | ---: | ---: |
| Sessioni del sito | 641 | 614 |
| Sessioni blog | 313 | 311 |
| Sessioni con aggiunte al carrello | 10 | 9 |
| Carrelli con aggiunte e apertura osservata | 5 | 4 |
| Tentativi Stripe | 11 | 8 |
| Tentativi chiusi senza pagamento | 8 | 5 |
| Importo dei tentativi chiusi | 519,60 € | 245,70 € |
| Importo delle opportunità chiuse, deduplicate con la definizione V8 | 315,70 € | 175,70 € |
| Visualizzazioni della latta EVO | 106 | 77 |
| Sessioni con visualizzazioni della latta EVO | 27 | 23 |
| Clic sulle card del blog | 8 | 7 |
| Conversione ecommerce | 1/641 · 0,156% | 1/614 · 0,163% |
| Incassi commerciali lordi | 434,90 € | 434,90 € |

Il valore automatico di novembre è composto da un preventivo di 300,00 €, un voucher di 70,00 € e un ordine ecommerce di 64,90 €. In Conti Leonardo è presente un valore manuale mensile di 370,00 €, che ha priorità nei calcoli gestionali. La differenza di 64,90 € è spiegata dalla rettifica salvata. Il motivo della rettifica richiede il riscontro di chi l’ha inserita.

## Interventi per punto

| Punto | Risultato |
| --- | --- |
| 1 · Traffico interno | Metrics consente di registrare e revocare il browser. Il cookie firmato e la registrazione server classificano il traffico anche quando cambia la rete. Dashboard, Metrics ed export condividono gli ambiti commerciale, interno e complessivo. |
| 2 · Storico | La registrazione recupera gli ID disponibili sul browser. Il gestionale può riclassificare separatamente un visitatore, una sessione o un carrello verificati. Le prove del 29 novembre sono collegate tramite ID esatti. |
| 3 · Finanza | Riconciliati incassi di canale e importo gestionale. Le rettifiche salvate restano la fonte del valore gestionale. Il ledger condiviso usa la data di pagamento e riconcilia rimborsi e duplicati. Le commissioni e il margine mantengono le rispettive indicazioni di copertura e stima. |
| 4 · Funnel | La conversione ecommerce conta sessioni con un acquisto shop collegato. Preventivi, voucher e degustazioni hanno coorti proprie. Le condizioni di sequenza usano le date degli eventi. I rapporti storici fra ordini e sessioni sono campi di compatibilità. |
| 5 · Stripe | Distinti tentativi aperti, ritorni da annullamento con sessione aperta, scadenze, annullamenti, errori e recuperi. Preventivo, proposta voucher e associazione verificata sessione–carrello consentono la deduplicazione. Un’opportunità con un tentativo ancora aperto resta aperta. |
| 6 · Carrelli | Le quantità movimentate e l’ultimo contenuto osservato sono separati. Il valore rilevato usa i prezzi di listino disponibili alla rilevazione. L’export indica quanti carrelli hanno un’istantanea completa e quali quantità storiche sono indisponibili. |
| 7 · Blog | Conservata la soglia del 20 novembre. Il percorso richiede la sequenza blog, eventuale clic e prodotto. Le aperture successive al blog contano anche quando la sessione conteneva una visita prodotto precedente. I clic sono esposti per posizione, articolo e sessione. |
| 8 · Latte | Conservata la soglia del 28 novembre. Il percorso selezione–aggiunta richiede la stessa variante e la sequenza temporale. Le aggiunte nuove registrano selezione esplicita, variante preimpostata o percorso diretto. Lo storico privo del segnale è classificato come sconosciuto. |
| 9 · Periodo | Le proiezioni impiegano i giorni completi in Europe/Rome dall’8 novembre, inclusi quelli a zero. L’export espone separatamente finestra selezionata, osservazione effettiva e campione operativo. |
| 10 · Test | I controlli V8 coprono segmentazione, denominatori, stati e canali Stripe, opportunità, riconciliazione e unità. I test di parità confrontano i due export e i dati passati alla pagina Metrics. |
| 11 · Implementazione | Export `metrics-export-v8` con alias precedenti, sorgenti comportamentali e fiscali condivise, compatibilità con gli eventi storici e nessuna migrazione richiesta. |

## File principali

- Registrazione, esclusione e dati storici in [analyticsExclusion.ts](../src/lib/server/analyticsExclusion.ts), [internalTrafficCookie.ts](../src/lib/server/internalTrafficCookie.ts), [analyticsIngest.ts](../src/lib/server/analyticsIngest.ts), [checkoutAudience.ts](../src/lib/server/checkoutAudience.ts) e [API admin](../src/app/api/admin/internal-traffic/route.ts).
- Classificazione dei flussi di acquisto e degustazione in [ordine](../src/app/api/order/route.ts), [lettura voucher](../src/lib/server/voucherMetrics.ts) e [tastingTraffic.ts](../src/lib/server/tastingTraffic.ts).
- Dataset e regole in [commerceInsights.ts](../src/lib/server/commerceInsights.ts), [metricsAnalyticsV6.ts](../src/lib/server/metricsAnalyticsV6.ts), [metricsAnalyticsV8.ts](../src/lib/server/metricsAnalyticsV8.ts) e [unifiedReportExport.ts](../src/lib/server/unifiedReportExport.ts).
- Interfaccia in [Metrics](../src/app/%5Blocale%5D/admin/metrics/page.tsx), [Dashboard](../src/app/%5Blocale%5D/admin/dashboard/page.tsx) e [gestione browser](../src/app/%5Blocale%5D/admin/metrics/InternalTrafficManager.tsx).
- Tracciamento e aggregazione in [CartContext.tsx](../src/context/CartContext.tsx), [cartBalanceMetrics.ts](../src/lib/server/cartBalanceMetrics.ts), [blogCardMetrics.ts](../src/lib/server/blogCardMetrics.ts) e [largeCanPricingMetrics.ts](../src/lib/server/largeCanPricingMetrics.ts).

## Verifica operativa

La suite server ha superato 168 test. L’export V8 è stato eseguito sui dati di produzione nei tre ambiti in sola lettura. Sono passati 36 controlli per il commerciale, 36 per l’interno e 35 per il complessivo. Le somme dei tentativi chiusi per giorno coincidono con la coorte Stripe in tutti gli ambiti.

Su PostgreSQL locale, una transazione di prova ha verificato riclassificazione, aggiornamento dei checkout, cookie firmato, cambio di identificativo anonimo e revoca. La transazione di prova è stata annullata. In produzione è stata effettuata soltanto la lettura usata per l’audit e la simulazione.

La versione V8 è nel repository locale. Dopo la pubblicazione, da Safari sull’iPhone si può aprire **Metrics → Gestisci traffico interno → Registra questo browser**. Se Safari ha un nuovo identificativo, il gestionale permette di applicare la riclassificazione allo storico verificato separatamente. La registrazione si applica al browser e al profilo che conservano il cookie. I checkout storici senza collegamento certo restano da identificare.
