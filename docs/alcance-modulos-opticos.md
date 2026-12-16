# Alcance nominal de transceptores

Na ficha da porta, **Módulo óptico** exibe o alcance de referência ao lado
do perfil, quando conhecido. A migração 057 mantém códigos, atribuições
e orçamento óptico existentes e acrescenta variantes comerciais SFP+ de
20, 60 e 100 km em LC duplex (duas fibras) e BiDi LC simplex (uma
fibra, com pares complementares de TX/RX). Ambas usam fibra monomodo. Confira o P/N e a ficha do fabricante;
igualdade de alcance/formato não garante compatibilidade.

- SFP+ 10G LR: 10 km; ER: 40 km; ZR comercial: 80 km.
- QSFP+ e QSFP28 LR4: 10 km; ER4: até 40 km nominal, conforme módulo/FEC; QSFP28 ZR4 comercial: 80 km.
- SFP 1G EX/ZX: referências comerciais de 40/70 km.
- GPON/XGS-PON, variantes genéricas e perfis comerciais sem referência
  inequívoca ficam sem valor; classe de orçamento óptico não é distância.

O valor é informativo. Não altera a potência TX, sensibilidade/limite RX,
comprimento óptico, conectores, validação de comprimento de onda ou
parâmetros de equipamentos. Verifique perdas medidas, margem, FEC,
dispersão, polaridade, limites de sobrecarga e equipamentos das duas pontas.

Referências primárias: [Cisco SFP/SFP+](https://www.cisco.com/c/en/us/td/docs/interfaces_modules/transceiver_modules/installation/note/78_15160.html),
[Cisco 40G QSFP](https://www.cisco.com/c/en/us/products/collateral/interfaces-modules/transceiver-modules/data_sheet_c78-660083.html),
[Cisco 100G QSFP](https://www.cisco.com/c/en/us/products/collateral/interfaces-modules/transceiver-modules/datasheet-c78-736282.html),
[FS SFP+ BX20/BX60](https://resource.fs.com/mall/resource/10g-sfp-cable-and-transceiver-modules-data-sheet-20250407151554.pdf)
e [FS BX100](https://resource.fs.com/mall/resource/sfp-10g45-bx100-data-sheet-20250604163046.pdf).
Fichas comerciais duplex: [FS 20 km](https://img-en.fs.com/file/datasheet/sfp-1-10glr20-i-datasheet.pdf),
[Trxcom 60 km](https://www.trxcom.com/products/62.html),
[SFPP10G-55-100 100 km (ficha do fabricante)](https://www.mouser.com/datasheet/2/1641/ds_FXC_SFPP10G_55_100-3542260.pdf).
Para EX/ZX, [ficha Cisco 1G](https://www.cisco.com/c/en/us/products/collateral/interfaces-modules/gigabit-ethernet-gbic-sfp-modules/datasheet-c78-366584.html).
