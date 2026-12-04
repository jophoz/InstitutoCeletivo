# Colocar o site no ar

Guia para publicar a Vitrine de Cursos num servidor próprio (VPS) com Docker e HTTPS. Siga na ordem; cada etapa diz como conferir se deu certo antes de passar para a próxima.

**Como fica no servidor:** o Caddy recebe os visitantes nas portas 80/443, cuida do certificado HTTPS (Let's Encrypt, renovação automática) e repassa ao app. O app e o banco não ficam expostos na internet.

```
visitante ──https──▶ Caddy (80/443) ──▶ app (Node, 127.0.0.1:3000) ──▶ Postgres (rede interna)
                                          └─ imagens enviadas: volume "uploads"
```

**Custo aproximado** (confira os preços na hora de contratar): VPS de R$ 30 a R$ 60/mês e domínio `.com.br` por cerca de R$ 40/ano.

---

## 1. Registrar o domínio

1. Em [registro.br](https://registro.br), crie a conta (pede CPF) e registre o domínio, por exemplo `seusite.com.br`.
2. Mantenha o DNS no próprio Registro.br. Ele será configurado na etapa 4, depois que você tiver o IP do servidor.

## 2. Contratar o servidor (VPS)

**Recomendado:** Hostinger, plano VPS KVM 1 ou KVM 2. Tem datacenter no Brasil (o site fica mais rápido para quem está aqui), aceita Pix e tem suporte em português. Alternativas equivalentes: Vultr ou AWS Lightsail (região São Paulo).

Na contratação:
- **Sistema:** Ubuntu 24.04 LTS, a versão "pura" (sem painel de controle).
- **Memória:** pelo menos 2 GB. Com 4 GB fica folgado.
- **Localização:** Brasil (São Paulo), se houver.
- **Chave SSH:** gere no seu Windows (PowerShell) e cole o conteúdo do arquivo `.pub` no painel do provedor:
  ```powershell
  ssh-keygen -t ed25519 -C "vitrine"
  Get-Content $HOME\.ssh\id_ed25519.pub
  ```
- **Firewall do painel** (se o provedor tiver): libere as portas 22, 80 e 443.

Anote o **IP** do servidor. Para testar o acesso: `ssh root@IP_DO_SERVIDOR`.

## 3. Preparar o servidor (uma vez só)

Faça tudo conectado como `root` (`ssh root@IP_DO_SERVIDOR`).

**3.1. Atualizar o sistema e ativar as atualizações automáticas de segurança**
```bash
apt update && apt upgrade -y
apt install -y unattended-upgrades git
dpkg-reconfigure -f noninteractive unattended-upgrades
```

**3.2. Criar o usuário `deploy`** (você não vai mais usar o root no dia a dia)
```bash
adduser deploy                       # defina uma senha (usada no sudo)
usermod -aG sudo deploy
mkdir -p /home/deploy/.ssh
cp /root/.ssh/authorized_keys /home/deploy/.ssh/
chown -R deploy:deploy /home/deploy/.ssh && chmod 700 /home/deploy/.ssh && chmod 600 /home/deploy/.ssh/authorized_keys
```
⚠️ **Antes de continuar**, abra OUTRO terminal e confirme que `ssh deploy@IP_DO_SERVIDOR` funciona. Se não funcionar, não siga para o 3.3, ou você fica sem acesso.

**3.3. Bloquear o login por senha e o login como root**
```bash
printf 'PasswordAuthentication no\nPermitRootLogin no\n' > /etc/ssh/sshd_config.d/99-vitrine.conf
systemctl restart ssh
```

**3.4. Firewall**
```bash
ufw allow OpenSSH && ufw allow 80/tcp && ufw allow 443/tcp && ufw allow 443/udp
ufw --force enable
```

**3.5. Swap de 2 GB** (o build do editor usa bastante memória; evita travar em servidores pequenos)
```bash
fallocate -l 2G /swapfile && chmod 600 /swapfile && mkswap /swapfile && swapon /swapfile
echo '/swapfile none swap sw 0 0' >> /etc/fstab
```

**3.6. Instalar o Docker** (repositório oficial, conforme docs.docker.com)
```bash
apt install -y ca-certificates curl
install -m 0755 -d /etc/apt/keyrings
curl -fsSL https://download.docker.com/linux/ubuntu/gpg -o /etc/apt/keyrings/docker.asc
chmod a+r /etc/apt/keyrings/docker.asc
echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/ubuntu $(. /etc/os-release && echo "$VERSION_CODENAME") stable" > /etc/apt/sources.list.d/docker.list
apt update
apt install -y docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
usermod -aG docker deploy
```

**3.7. Pasta do site**
```bash
mkdir -p /srv/vitrine && chown deploy:deploy /srv/vitrine
```

✅ **Conferir:** saia (`exit`), entre como `ssh deploy@IP_DO_SERVIDOR` e rode `docker compose version`. Deve mostrar a versão, sem erro de permissão.

> Daqui em diante, use sempre o usuário **deploy**.

## 4. Apontar o domínio para o servidor

No Registro.br, abra o domínio, depois **DNS → Editar zona** e crie:

| Tipo | Nome | Valor |
|------|------|-------|
| A | *(vazio, ou @)* | IP_DO_SERVIDOR |
| A | www | IP_DO_SERVIDOR |

✅ **Conferir** (pode levar de minutos a algumas horas): no seu PC, `nslookup seusite.com.br` deve responder com o IP do servidor. **Só siga para a etapa 7 depois disso**: sem o DNS certo, o certificado HTTPS não é emitido.

## 5. Baixar o código

```bash
cd /srv/vitrine
git clone https://github.com/jophoz/InstitutoCeletivo.git .
```
(O nome da pasta não importa: o `docker-compose.yml` fixa o nome do projeto em `projetovitrinecursos`, então os volumes e containers têm sempre o mesmo nome.)
(Se o repositório virar privado, cadastre no GitHub uma *deploy key* somente leitura com uma chave SSH gerada no servidor e use o endereço `git@github.com:...`.)

## 6. Configurar o `.env`

**6.1. Gerar o arquivo com senhas do banco e chave de API aleatórias** (o Node roda dentro de um container, então não precisa instalá-lo no servidor):
```bash
docker run --rm --user "$(id -u):$(id -g)" -v "$PWD":/w -w /w node:22-alpine node scripts/gerar-env.js
```

**6.2. Editar o arquivo:** `nano .env` (salvar: Ctrl+O, Enter; sair: Ctrl+X)
- **Descomente** (tire o `#` do começo) as duas linhas:
  ```
  COMPOSE_FILE=docker-compose.yml:docker-compose.prod.yml
  COMPOSE_PATH_SEPARATOR=:
  ```
- **Preencha:**
  ```
  DOMAIN=seusite.com.br
  ACME_EMAIL=seu@email.com
  ```
- `COOKIE_SECURE` pode ficar como está: com o `docker-compose.prod.yml`, ele, `PUBLIC_URL` e `TRUST_PROXY` são definidos automaticamente a partir do `DOMAIN`. (Sem o Caddy, com outro proxy na frente, acrescente `PUBLIC_URL=https://seusite.com.br` e `TRUST_PROXY=1` ao `.env`.)

**6.3. Proteger o arquivo:** `chmod 600 .env`

**6.4. Guardar as senhas do banco (`POSTGRES_PASSWORD` e `APP_DB_PASSWORD`), a `ADMIN_API_KEY` e a `KIWIFY_ENCRYPTION_KEY`** num gerenciador de senhas. A `KIWIFY_ENCRYPTION_KEY` criptografa as chaves das contas Kiwify guardadas no banco: se ela se perder, basta conectar as contas de novo na aba Empresas. O app conecta ao banco com o usuário `APP_DB_USER`, que só lê e grava dados; o `POSTGRES_USER` (dono do banco) fica para as migrations e os backups. Sem elas, os backups continuam restauráveis, mas você perde o acesso de automação.

## 7. Subir o site

```bash
docker compose up -d --build
```
A primeira vez leva alguns minutos (o build compila o editor). Depois:
```bash
docker compose ps             # db, app e caddy "Up", com db e app "(healthy)"
docker compose logs caddy     # procure "certificate obtained successfully"
```

✅ **Conferir:** abra `https://seusite.com.br/api/health`. Deve aparecer `{"status":"ok","database":"connected"}` com o cadeado do HTTPS.

## 7.1. (Opcional) Levar o conteúdo do seu PC para o servidor

O GitHub guarda **só o código**. O banco (produtos, páginas de vendas, blocos salvos, empresas, contas Kiwify, administrador, números do Resumo) e as imagens enviadas pelo painel ficam no seu PC, e o servidor novo começa vazio. Se você já cadastrou tudo no PC e quer o mesmo conteúdo no servidor:

**a) No seu PC** (Git Bash, na pasta do projeto, com o Docker rodando):
```bash
sh scripts/backup.sh
```
Gera em `backups/` um `db-….dump` (banco) e um `uploads-….tar.gz` (imagens). A pasta `backups/` não vai para o GitHub (tem todos os dados do site): nunca a coloque num commit.

**b) Copie a `KIWIFY_ENCRYPTION_KEY` do `.env` do PC para o `.env` do servidor** e rode `docker compose up -d` no servidor. As chaves das contas Kiwify estão criptografadas com ela; sem a mesma chave, tudo funciona, mas é preciso conectar as contas de novo na aba Empresas.

**c) Envie os arquivos** (PowerShell, na pasta do projeto):
```powershell
scp backups\db-*.dump backups\uploads-*.tar.gz deploy@IP_DO_SERVIDOR:/srv/vitrine/backups/
```

**d) No servidor**, restaure e acerte as permissões do usuário do app no banco restaurado:
```bash
cd /srv/vitrine
sh scripts/restore.sh backups/db-AAAA-MM-DD_HHMM.dump backups/uploads-AAAA-MM-DD_HHMM.tar.gz
docker compose run --rm migrate
```

Atenção:
- **A restauração substitui tudo** o que houver no servidor. Use só na primeira vez, com o servidor vazio. Para atualizar um site que já está no ar, siga a etapa 11 (os dados de lá continuam).
- **O administrador vem junto:** pule a etapa 8 e entre no painel com o mesmo login do PC.
- **Vem tudo o que está no banco do PC**, inclusive visitas e cliques de teste no Resumo. Se preferir começar limpo, não restaure: crie o administrador (etapa 8) e cadastre o conteúdo direto no painel do servidor.

## 7.2. Levar o conteúdo pelo painel (sem acesso ao servidor)

Quem não tem acesso ao terminal do servidor (ou o site já está no ar com outro conteúdo) usa a aba **Backup** do painel:

1. No painel do **PC**: Backup → **Baixar backup**. Vem um arquivo `backup-site-….json` com produtos, páginas de vendas (rascunho e publicada), blocos salvos, empresas e imagens.
2. No painel do **site no ar**: Backup → **Escolher arquivo de backup** → confira o resumo → **Importar neste site**.
3. Se usar a Kiwify, conecte as contas de novo em **Empresas** (as chaves não vão no arquivo).

Como funciona:
- **Mescla, não substitui:** cada item do arquivo é criado ou atualizado (pelo mesmo ID); o que existe só no site de destino continua lá. Importar o mesmo arquivo de novo não duplica nada.
- **Não vão no arquivo:** usuários do painel, contas Kiwify, visitas e vendas do Resumo, e os textos fixos do site (`public/data/site.js`, que vão pelo código).
- **Os dois sites precisam estar na mesma versão do código** (mesmas migrations); senão a importação é recusada. Atualize o servidor antes (etapa 11).
- As imagens são enviadas uma a uma, então nenhum limite de tamanho do servidor atrapalha. Se alguma falhar, nada do conteúdo é gravado; basta importar de novo.
- Um produto do arquivo com o mesmo endereço (slug) de **outro** produto do site de destino cancela a importação, com aviso.

A mesma aba serve de **cópia de segurança** do site no ar: baixe um backup de tempos em tempos e guarde fora do servidor (complementa a etapa 10, que precisa de acesso ao servidor).

## 8. Criar o administrador do painel

```bash
docker compose run --rm app node scripts/admin-user.js seu@email.com
```
O script pede a senha (mínimo 12 caracteres). Ele só é necessário para o **primeiro** administrador: os próximos são adicionados no próprio painel, na aba **Usuários**, onde cada um também troca a própria senha (botão **Trocar senha** ao lado do próprio e-mail). Um administrador não consegue tirar o acesso de outro: cada um só remove o próprio acesso (botão **Remover meu acesso**, que pede a senha atual e não deixa o último administrador sair). Para remover outra pessoa, apague a linha dela na tabela `admin_users` direto no banco.

O script continua servindo para recuperar o acesso, se todos esquecerem a senha: rode o mesmo comando com um e-mail existente para definir uma senha nova (as sessões abertas dele são encerradas).

## 8.1. Conectar as contas Kiwify (uma por professor)

Cada professor vende pela própria conta Kiwify. Para o preço e o link de checkout virem direto da Kiwify:
1. Na Kiwify do professor: **Apps > API > Criar API Key**. Copie o **Client ID**, o **Client Secret** e o **Account ID**.
2. No painel: aba **Empresas** > **Editar** a empresa do professor > **Conta Kiwify**: cole os três valores e clique em **Conectar**. O site testa as chaves antes de guardar.
3. Em **Editar produto > Venda**, escolha o **Produto na Kiwify** e o **Link de checkout**. Ao salvar, preço e link são preenchidos e passam a se atualizar sozinhos a cada 6 horas (ou na hora, pelo botão **Atualizar agora**).

Sem conta conectada, o preço e o link continuam sendo preenchidos à mão, como antes.

**Vendas no Resumo do painel.** Com a conta conectada, o site também busca as vendas a cada hora (botão **Atualizar vendas** no Resumo para buscar na hora) e mostra vendas e faturamento por produto e por origem. A API Key precisa ter acesso a **produtos e vendas** (escopos `products` e `sales`). Se o Resumo mostrar "A Kiwify recusou o acesso", crie uma nova API Key com esses acessos e conecte de novo. Nenhum dado pessoal do comprador (nome, e-mail, CPF) é guardado no site: ele continua só na Kiwify.

**Saber de onde vêm as visitas e as vendas.** Nos links que você divulgar, acrescente a origem no final: `https://seusite.com.br/p/endereco-do-produto?utm_source=instagram` (ou `whatsapp`, `youtube`, `email`...). Para separar campanhas, use também `&utm_campaign=nome-da-campanha`. O Resumo agrupa visitas, cliques e vendas por essa origem, e o botão de compra repassa a origem para o checkout da Kiwify.

## 8.2. Medir os anúncios da Meta (pixel no site e na Kiwify)

Só é necessário para quem anuncia no Facebook ou no Instagram. O mesmo pixel trabalha em dois lugares:

| Quem envia | Evento | Quando |
|---|---|---|
| nosso site | `PageView` e `ViewContent` | a pessoa abre a página do produto (`/p/...` ou `/produto`) |
| nosso site | `AddToCart` | a pessoa clica num botão de compra (cada opção com o preço dela) |
| Kiwify | `InitiateCheckout` | o checkout abre |
| Kiwify | `Purchase` | a compra é aprovada (confirmado no cartão; Pix e boleto, conferir) |

O site **não** envia `InitiateCheckout` nem `Purchase`, que vêm da Kiwify: enviar dos dois lados contaria tudo duas vezes. Por isso, o clique em "comprar" é o `AddToCart`: dá para usá-lo em públicos ("clicou em comprar e não comprou") e em conversões.

**Só quem aceita os cookies é medido no site.** As páginas de produto com pixel mostram um aviso com **Recusar** e **Aceitar**. Antes do aceite, nada da Meta carrega. A escolha vale 6 meses e pode ser mudada em **Preferências de cookies**, no rodapé. A contagem própria do Resumo continua para todos, por isso o Resumo sempre mostra mais visitas e cliques que a Meta. O aviso do site não controla o pixel do checkout da Kiwify.

**Como a compra é ligada ao anúncio:** quem chega por um anúncio traz no endereço o `fbclid` (código do clique). Com o aceite, o botão de compra leva esse código até o checkout da Kiwify (`/comprar/...` repassa), e o pixel de lá relaciona o `InitiateCheckout` e o `Purchase` ao mesmo clique. Se a pessoa navegar pelo site antes, o código sai do cookie `_fbc` que o pixel guardou.

**Antes de ativar:** peça revisão jurídica da Política de Privacidade (`public/privacidade.html`) e do aviso de cookies, inclusive da necessidade de consentimento no checkout. Publique a versão revisada (etapa 11), com a data atualizada.

### Configurar

Comece com **um produto**. Só configure os outros depois dos testes abaixo.

1. **Na Meta**, abra o Gerenciador de Eventos, crie ou escolha o pixel da empresa que vende o produto e copie o ID (só números). Verifique o domínio do site. Desligue os eventos automáticos sem código e a correspondência avançada automática: o site já envia só os eventos da tabela, e o resto coletaria mais dados do que o aviso informa.
2. **No painel**, aba **Empresas** > **Editar** a empresa > **Pixel da Meta**: cole o ID e clique em **Salvar**. Vale para todos os produtos dela. Produto sem empresa usa o pixel da empresa padrão; empresa sem ID fica sem pixel (nunca usa o de outra).
3. **Na Kiwify**, abra **Produtos** > o produto > **Configurações** > **Pixels de conversão**. Informe o **mesmo ID** e escolha o domínio verificado na Meta. Se ela pedir mudança de DNS, siga o tutorial dela e **não altere os registros que apontam para o site** (etapa 4).
4. **Pix e boleto:** confira no painel ou com o suporte da Kiwify quando cada um envia `Purchase`. Pix ou boleto gerado e ainda não pago não deve contar como venda.
5. **API de Conversões (opcional, na Kiwify):** antes de ativar, siga o tutorial atual da Kiwify e confirme como ela evita contar a mesma compra duas vezes. Se houver um token de acesso, trate-o como senha: não o coloque no código nem neste guia.
6. **Domínios permitidos na Meta:** se essa lista estiver ativa, inclua o domínio do site **e** o domínio em que o pixel da Kiwify dispara. Ela também impede que cópias do site enviem eventos para o pixel.
7. **Links dos anúncios:** use `utm_source`, `utm_medium` e `utm_campaign` (ver 8.1). Exemplo:
   `https://seusite.com.br/p/endereco-do-produto?utm_source=meta&utm_medium=anuncio&utm_campaign=lancamento`
   A Meta acrescenta o `fbclid` sozinha.

Pode aparecer no checkout um pixel que vocês não cadastraram. Segundo a Kiwify, é o `PageView` do pixel dela, que não afeta os eventos de vocês.

### Testar

Use os **Eventos de teste** da Meta ou a extensão **Meta Pixel Helper**, numa janela anônima.

- [ ] Abra a página do produto: o aviso de cookies aparece e **nada** chega à Meta. Clique em **Recusar**, recarregue: continua sem nada.
- [ ] Em **Preferências de cookies** (rodapé), clique em **Aceitar**: chegam **um** `PageView` e **um** `ViewContent`, com o produto e o preço.
- [ ] Clique no botão de compra: chega um `AddToCart` e, no checkout, **um** `InitiateCheckout` da Kiwify. Se houver **Melhor opção**, teste o botão dela também (o `AddToCart` vem com o preço dela). Se ela levar a outro produto da Kiwify, configure o pixel nesse produto antes.
- [ ] Abra a página com `?fbclid=teste123456` no fim do endereço, aceite e clique em comprar: o endereço do checkout da Kiwify deve terminar com `fbclid=teste123456`.
- [ ] Na mesma página, em **Preferências de cookies**, clique em **Recusar** e depois em comprar: o endereço do checkout não pode ter `fbclid`.
- [ ] Sem recarregar, volte a **Aceitar** e clique em comprar: o `AddToCart` chega de novo, sem repetir o `PageView`, e o `fbclid=teste123456` volta ao endereço.
- [ ] Faça uma compra real no cartão e outra no Pix, se ativo. Confira quando o `Purchase` chega, o valor, a moeda e se ele não aparece duas vezes. Se houver boleto, confira ao gerar e depois de pagar. Reembolse as compras de teste; elas ainda podem aparecer nos relatórios.
- [ ] Depois, faça uma compra a partir de um anúncio real e aguarde o relatório da Meta. Os Eventos de teste mostram que o evento chegou, **não** que a venda foi ligada ao anúncio.
- [ ] Repita a configuração na Kiwify em **cada produto vendido**, inclusive os usados só na **Melhor opção** e sem página no site.

Um único teste não mede a qualidade da atribuição. Acompanhe as primeiras vendas e compare a Meta, a Kiwify e o Resumo do painel. Os totais podem ser diferentes, porque cada um conta de um jeito.

**Para desligar:** no site, apague o ID na aba **Empresas** (as páginas abertas depois disso não carregam o pixel). Na Kiwify, remova o pixel de cada produto e, se estiver ativa, desligue a API de Conversões. Depois, atualize a Política de Privacidade.

Referência: [como configurar o pixel na Kiwify](https://help.kiwify.com/en/article/how-to-set-up-the-facebook-pixel-1oxa7i0/) (em inglês, atualizado em 10/04/2024; os menus podem ter mudado).

## 9. Testar tudo

- [ ] `http://seusite.com.br` redireciona para `https://`.
- [ ] `https://www.seusite.com.br` redireciona para `https://seusite.com.br`.
- [ ] Login em `https://seusite.com.br/admin/login.html`.
- [ ] Enviar uma imagem, editar um produto e publicar a página de vendas.
- [ ] Abrir `/p/endereco-do-produto` numa aba anônima.
- [ ] Colar o link da página no WhatsApp: a prévia aparece com imagem e título.
- [ ] O botão de compra leva ao checkout da Kiwify.

## 10. Backup automático

**10.1. Primeiro backup, feito à mão** (cria a pasta `backups/`):
```bash
sh /srv/vitrine/scripts/backup.sh
ls -lh /srv/vitrine/backups
```

**10.2. Agendar todo dia às 3h:** `crontab -e` e acrescente:
```
0 3 * * * sh /srv/vitrine/scripts/backup.sh >> /srv/vitrine/backups/backup.log 2>&1
```
Os backups com mais de 14 dias são apagados sozinhos.

**10.3. Ter uma cópia FORA do servidor.** Se o servidor for perdido, os backups dentro dele vão junto. Escolha ao menos uma opção:
- ative os **snapshots/backups automáticos** do provedor (a Hostinger oferece no painel);
- baixe pelo painel (aba **Backup**, ver 7.2) — não precisa de acesso ao servidor;
- de tempos em tempos, baixe para o seu PC (PowerShell):
  ```powershell
  scp deploy@IP_DO_SERVIDOR:/srv/vitrine/backups/*.dump deploy@IP_DO_SERVIDOR:/srv/vitrine/backups/*.tar.gz .
  ```

**10.4. Restaurar** (substitui os dados atuais e pede confirmação):
```bash
cd /srv/vitrine
sh scripts/restore.sh backups/db-AAAA-MM-DD_HHMM.dump backups/uploads-AAAA-MM-DD_HHMM.tar.gz
```
Faça um teste de restauração uma vez, logo depois de colocar o site no ar. Backup que nunca foi restaurado não é garantia.

## 11. Atualizar o site depois de mudanças no código

No seu PC, faça commit e `git push`. No servidor:
```bash
cd /srv/vitrine
git pull
docker run --rm --user "$(id -u):$(id -g)" -v "$PWD":/w -w /w node:22-alpine node scripts/gerar-env.js   # acrescenta ao .env variáveis novas (não mexe nas existentes)
docker compose up -d --build     # as migrations do banco rodam sozinhas antes do app subir
docker image prune -f            # apaga imagens antigas (economiza disco)
```
Se algo der errado, volte para a versão anterior com `git log --oneline` e `git checkout <commit>`, depois rode `docker compose up -d --build` de novo. Atenção: se a versão nova trouxe migration, restaure também o backup do banco.

## 12. Antes de divulgar

- Confira no painel os **links de checkout da Kiwify** de cada produto.
- Revise `public/data/site.js` (nome, slogan, contato e redes sociais), faça commit e atualize (etapa 11).
- Opcional: cadastre o site no [Google Search Console](https://search.google.com/search-console) para acompanhar como ele aparece nas buscas.
- Recomendado: cadastre um **monitor de disponibilidade** gratuito (ex.: UptimeRobot) apontando para
  `https://SEU-DOMINIO/api/health`. Ele avisa por e-mail se o site sair do ar.

## 13. Desempenho

- **Teste de carga:** `node scripts/teste-carga.js https://SEU-DOMINIO 20 10` (20 visitantes ao mesmo
  tempo por 10 s em cada página principal). Mostra pedidos por segundo, tempo médio, p95/p99 e erros.
  Rode fora do horário de vendas e compare com rodadas anteriores depois de mudanças grandes.
  Referência no computador de desenvolvimento (Docker local, 20 conexões): páginas do site
  ~4.000 pedidos/s, API do catálogo ~2.000/s, página de vendas ~650/s, todas sem erros e com p99
  abaixo de 60 ms.
- **Consultas lentas:** o banco registra toda consulta acima de 500 ms. Para ver:
  `docker compose logs db | grep duration`. Vazio = nenhuma consulta lenta.
- **Uso de CPU, memória e disco:** `docker stats --no-stream` e `df -h`.
- **Cache no navegador:** CSS e JS saem com a versão na URL (`site.css?v=…`) e ficam guardados no
  navegador por 1 ano. Ao atualizar o site (etapa 11), as páginas passam a apontar para a versão nova
  sozinhas, sem precisar limpar o cache.
- **Imagens:** cada imagem enviada ganha versões de 480 e 960 px, e o navegador baixa a que serve
  para a tela. As imagens enviadas antes disso são convertidas sozinhas quando o app inicia (veja
  `docker compose logs app`).

---

## Problemas comuns

| Sintoma | Causa provável e solução |
|---|---|
| O site não abre e o log do Caddy fala em "challenge failed" | DNS ainda não aponta para o servidor (etapa 4) ou portas 80/443 bloqueadas no firewall do painel do provedor. Corrija e rode `docker compose restart caddy`. |
| `docker compose` reclama de `DOMAIN` ou `ACME_EMAIL` | Faltou preencher no `.env` (etapa 6.2). |
| `docker compose` reclama de `APP_DB_USER` ou `APP_DB_PASSWORD` | `.env` criado antes dessas variáveis existirem. Rode o `gerar-env.js` (comando da etapa 11): ele só acrescenta o que falta. |
| Login dá "Muitas tentativas" para todo mundo | `TRUST_PROXY` errado. Com o Cloudflare em modo proxy (nuvem laranja) na frente, são 2 proxies: acrescente `TRUST_PROXY: "2"` no `docker-compose.prod.yml`. |
| O build trava ou o servidor fica lento | Pouca memória: confira a swap (`free -h`) ou aumente o plano. |
| A aba Empresas diz que falta `KIWIFY_ENCRYPTION_KEY` | `.env` criado antes dessa variável existir. Rode o `gerar-env.js` (comando da etapa 11) e `docker compose up -d`. |
| Ver os erros do app | `docker compose logs app --tail 100` |

**Nunca apague o volume `caddy_data`** (ele guarda os certificados; o Let's Encrypt limita quantas vezes um domínio pode pedir certificado novo por semana). Também nunca apague os volumes `postgres_data` e `uploads` (os dados do site). Ou seja: **não use** `docker compose down -v`.
