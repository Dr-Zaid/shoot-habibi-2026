/**
 * Not part of the game. A denylist for tests/teams-names.test.ts: surnames and nicknames of well-known real footballers, and names of real
 * clubs, written from memory (so it is wide but not complete; every one of the 144 names was also checked by a web search, see the report
 * of the builder who wrote the teams). The test fails when an invented name is equal to one of these or a small change from it
 * ("a real person or club with the name changed is still a copy", CLAUDE.md). Lower case, no accents.
 */
export const REAL_PLAYER_NAMES: readonly string[] = `
pele garrincha zico socrates romario ronaldo ronaldinho rivaldo kaka robinho neymar cafu dida taffarel bebeto careca falcao jairzinho tostao
rivelino gerson didi zagallo dunga juninho paulinho fred hulk oscar willian fernandinho fabinho casemiro marcelo alisson ederson marquinhos
danilo richarlison vinicius rodrygo raphinha antony gabigol hernanes ramires firmino coutinho paqueta militao maicon lucio juan kleberson
denilson edmundo adriano elano diego elias giovane mazinho aldair branco leonardo muller rai zinho rafinha thiago dede deco pepe anderson
baggio maldini baresi totti pirlo buffon cannavaro nesta gattuso inzaghi vieri zola rossi riva mazzola rivera zoff scirea gentile tardelli
conti altobelli schillaci donadoni vialli mancini ancelotti costacurta albertini zambrotta grosso toni materazzi camoranesi gilardino
natale balotelli cassano chiellini bonucci barzagli rossi verratti marchisio immobile insigne chiesa jorginho donnarumma belotti
bernardeschi zaza pelle candreva florenzi darmian acerbi quagliarella borriello toldo peruzzi pagliuca casiraghi signori livio fiore
panucci ferrara tacchinardi pessotto ambrosini seedorf pellegrini zanetti bergomi zenga brambilla sivori facchetti burgnich cabrini
iniesta xavi casillas puyol pique ramos busquets villa torres raul hierro butragueno zubizarreta guardiola luisenrique michel camacho
gento distefano suarez kubala alonso silva mata fabregas pedro navas cazorla alba carvajal isco asensio morata koke saul rodri pedri gavi
olmo ferran nacho azpilicueta degea kepa reina valdes arbeloa albiol capdevila marchena senna juanfran bartra llorente aduriz
etxeberria guerrero juanito manolito carlitos pablito jaimito chicharito pipita fideo kun apache cuchu loco burrito pulga pibe tigre
maradona messi batistuta crespo kempes passarella ardiles caniggia redondo simeone ayala veron riquelme aimar saviola tevez aguero higuain
dimaria mascherano lavezzi zabaleta otamendi romero martinez lautaro dybala depaul paredes macallister enzo alvarez molina tagliafico
acuna correa locelso pastore banega biglia gago demichelis heinze samuel sorin cambiasso almeyda sensini pochettino burruchaga valdano
fillol pumpido goycochea chilavert cavani zidane henry platini cantona vieira makelele thuram desailly blanc lizarazu deschamps petit
trezeguet anelka ribery benzema griezmann mbappe pogba kante giroud lloris varane umtiti lukaku hazard debruyne kompany courtois
vertonghen alderweireld fellaini witsel lewandowski kane rooney beckham gerrard lampard scholes owen shearer lineker charlton moore
keegan platt gascoigne seaman terry ferdinand cole neville giggs keane figo ruicosta eusebio nani quaresma pires cruyff vanbasten gullit
rijkaard bergkamp kluivert davids vannistelrooy robben vanpersie sneijder dejong deligt vandijk depay wijnaldum blind beckenbauer
klose ballack neuer lahm schweinsteiger ozil kroos reus gotze hummels boateng kahn matthaus klinsmann voller brehme rummenigge salah
mane drogba etoo essien toure weah okocha kanu aubameyang mahrez son kagawa honda nakata cahill kewell vidic ibrahimovic larsson zlatan
haaland odegaard hakimi ziyech bale ramsey hughes rush southall schmeichel laudrup forlan godin valverde james valderrama higuita
asprilla sanchez vidal zamorano salas radhi jafar akram mahmoud saeed
ronaldinho robinho juninho paulinho marquinhos ricardinho marcelinho jorginho fabinho zezinho claudinho vitinho zizinho tiquinho
gonzalez hernandez fernandez rodriguez lopez perez ramirez gomez jimenez nunez benitez velez juarez gutierrez vazquez ibanez ortiz
diaz torres moreno munoz alonso gil serrano blanco molina morales ortega delgado castro navarro dominguez vega sosa herrera medina
`.split(/\s+/).filter(Boolean);

export const REAL_CLUB_NAMES: readonly string[] = [
  'real madrid', 'barcelona', 'atletico madrid', 'sevilla', 'valencia', 'villarreal', 'real sociedad', 'athletic bilbao', 'real betis', 'celta vigo',
  'manchester united', 'manchester city', 'liverpool', 'chelsea', 'arsenal', 'tottenham hotspur', 'newcastle united', 'leeds united', 'west ham united',
  'everton', 'aston villa', 'leicester city', 'blackburn rovers', 'bristol rovers', 'tranmere rovers', 'doncaster rovers', 'sheffield united', 'west bromwich albion',
  'bayern munich', 'borussia dortmund', 'bayer leverkusen', 'rb leipzig', 'schalke', 'werder bremen', 'hamburg', 'eintracht frankfurt', 'wolfsburg',
  'juventus', 'ac milan', 'inter milan', 'napoli', 'roma', 'lazio', 'fiorentina', 'atalanta', 'torino', 'sampdoria', 'genoa', 'parma', 'udinese',
  'paris saint-germain', 'olympique marseille', 'olympique lyon', 'monaco', 'lille', 'nice', 'rennes', 'bordeaux', 'saint-etienne', 'nantes',
  'ajax', 'psv eindhoven', 'feyenoord', 'az alkmaar', 'twente', 'benfica', 'porto', 'sporting cp', 'sporting lisbon', 'sporting gijon', 'braga',
  'celtic', 'rangers', 'hearts', 'hibernian', 'aberdeen', 'dundee united', 'galatasaray', 'fenerbahce', 'besiktas', 'trabzonspor',
  'boca juniors', 'river plate', 'independiente', 'racing club', 'san lorenzo', 'estudiantes', 'newells old boys', 'rosario central',
  'flamengo', 'fluminense', 'corinthians', 'palmeiras', 'santos', 'sao paulo', 'gremio', 'internacional', 'vasco da gama', 'botafogo', 'cruzeiro', 'atletico mineiro',
  'zenit', 'spartak moscow', 'cska moscow', 'dynamo kyiv', 'shakhtar donetsk', 'club brugge', 'anderlecht', 'basel', 'young boys', 'red star belgrade',
  'al hilal', 'al nassr', 'al ahli', 'al ittihad', 'al zawraa', 'al shorta', 'al quwa al jawiya', 'al talaba', 'duhok', 'erbil', 'club america', 'chivas', 'inter miami', 'la galaxy',
];
