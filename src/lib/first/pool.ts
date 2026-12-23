// The players dealt in a first draft: per position, stars, solid buys and bargains. Every deal
// takes one of each, so there is always a dear, a middling and a cheap card. Names, ratings and
// prices are a snapshot of public.footballers (they barely move); the match uses the live ratings.
import type { Role } from '../engine/types.ts';

export interface FirstCard { id: string; name: string; ovr: number; price: number }
const c = (id: string, name: string, ovr: number, price: number): FirstCard => ({ id, name, ovr, price });

export const POOL: Partial<Record<Role, [FirstCard[], FirstCard[], FirstCard[]]>> = {
  ST: [
    [c('erling-haaland-2000', 'Haaland', 91, 174), c('kylian-mbappe-1998', 'Mbappé', 91, 157), c('ousmane-dembele-1997', 'Dembélé', 90, 87), c('julian-alvarez-2000', 'Alvarez', 86, 87)],
    [c('harry-kane-1993', 'Kane', 90, 52), c('lautaro-martinez-1997', 'Martínez', 87, 74), c('alexander-isak-1999', 'Isak', 86, 74), c('viktor-gyokeres-1998', 'Gyökeres', 86, 57)],
    [c('cristiano-ronaldo-1985', 'Cristiano Ronaldo', 84, 9), c('robert-lewandowski-1988', 'Lewandowski', 84, 6), c('serhou-guirassy-1996', 'Guirassy', 85, 28), c('deniz-undav-1996', 'Undav', 85, 19)],
  ],
  LW: [
    [c('vini-jr-2000', 'Vini Jr.', 89, 122), c('khvicha-kvaratskhelia-2001', 'Kvaratskhelia', 89, 122)],
    [c('raphinha-1996', 'Raphinha', 88, 61), c('luis-diaz-1997', 'Díaz', 88, 61), c('bradley-barcola-2002', 'Barcola', 85, 61), c('nico-williams-2002', 'Nico Williams', 84, 35)],
    [c('yannick-carrasco-1993', 'Carrasco', 82, 4), c('sadio-mane-1992', 'Mané', 82, 5), c('leandro-trossard-1994', 'Trossard', 82, 16), c('jack-grealish-1995', 'Grealish', 82, 17)],
  ],
  RW: [
    [c('lamine-yamal-2007', 'Lamine Yamal', 90, 174), c('michael-olise-2001', 'Olise', 90, 131), c('desire-doue-2005', 'Doué', 86, 104)],
    [c('bukayo-saka-2001', 'Saka', 87, 96), c('rayan-cherki-2003', 'Cherki', 86, 78), c('bryan-mbeumo-1999', 'Mbeumo', 84, 65), c('antoine-semenyo-2000', 'Semenyo', 85, 70)],
    [c('mohamed-salah-1992', 'Salah', 87, 19), c('domenico-berardi-1994', 'Berardi', 82, 6), c('riccardo-orsolini-1997', 'Orsolini', 82, 13), c('kingsley-coman-1996', 'Coman', 83, 17)],
  ],
  AM: [
    [c('jude-bellingham-2003', 'Bellingham', 90, 113), c('jamal-musiala-2003', 'Musiala', 87, 87), c('florian-wirtz-2003', 'Wirtz', 86, 87), c('cole-palmer-2002', 'Palmer', 85, 87)],
    [c('bruno-fernandes-1994', 'Bruno Fernandes', 89, 30), c('dominik-szoboszlai-2000', 'Szoboszlai', 86, 87), c('phil-foden-2000', 'Foden', 84, 61), c('dani-olmo-1998', 'Dani Olmo', 84, 52)],
    [c('lionel-messi-1987', 'Messi', 89, 13), c('kevin-de-bruyne-1991', 'De Bruyne', 85, 7), c('isco-1992', 'Isco', 83, 3), c('paulo-dybala-1993', 'Dybala', 85, 4)],
  ],
  CM: [
    [c('pedri-2002', 'Pedri', 90, 131), c('vitinha-2000', 'Vitinha', 90, 122), c('joao-neves-2004', 'João Neves', 88, 122)],
    [c('federico-valverde-1998', 'Valverde', 87, 78), c('nicolo-barella-1997', 'Barella', 87, 44), c('enzo-fernandez-2001', 'Fernández', 86, 78), c('bruno-guimaraes-1997', 'Bruno Guimarães', 86, 61)],
    [c('luka-modric-1985', 'Modrić', 85, 3), c('adrien-rabiot-1995', 'Rabiot', 85, 16), c('sergej-milinkovic-savic-1995', 'Milinković-Savić', 84, 10), c('rodrigo-de-paul-1994', 'De Paul', 83, 12)],
  ],
  DM: [
    [c('declan-rice-1999', 'Rice', 88, 104), c('moises-caicedo-2001', 'Caicedo', 86, 87), c('sandro-tonali-2000', 'Tonali', 85, 70)],
    [c('rodri-1996', 'Rodri', 90, 44), c('zubimendi-1999', 'Zubimendi', 84, 65), c('ryan-gravenberch-2002', 'Gravenberch', 85, 70), c('aurelien-tchouameni-2000', 'Tchouaméni', 84, 61)],
    [c('joshua-kimmich-1995', 'Kimmich', 88, 30), c('granit-xhaka-1992', 'Xhaka', 85, 7), c('casemiro-1992', 'Casemiro', 83, 5), c('n-golo-kante-1991', 'Kanté', 83, 3)],
  ],
  CB: [
    [c('william-saliba-2001', 'Saliba', 88, 87), c('pau-cubarsi-2007', 'Pau Cubarsí', 86, 70), c('willian-pacho-2001', 'Pacho', 89, 70), c('marc-guehi-2000', 'Guéhi', 85, 61)],
    [c('gabriel-1997', 'Gabriel', 89, 65), c('alessandro-bastoni-1999', 'Bastoni', 86, 57), c('ruben-dias-1997', 'Rúben Dias', 87, 48), c('dayot-upamecano-1998', 'Upamecano', 87, 61), c('josko-gvardiol-2002', 'Gvardiol', 85, 61)],
    [c('virgil-van-dijk-1991', 'Van Dijk', 88, 13), c('marquinhos-1994', 'Marquinhos', 87, 24), c('aymeric-laporte-1994', 'Laporte', 84, 7), c('jonathan-tah-1996', 'Tah', 87, 24), c('kim-min-jae-1996', 'Kim Min Jae', 83, 17)],
  ],
  LB: [
    [c('nuno-mendes-2002', 'Nuno Mendes', 89, 70), c('nico-o-reilly-2005', "O'Reilly", 83, 61), c('riccardo-calafiori-2002', 'Calafiori', 82, 48)],
    [c('federico-dimarco-1997', 'Dimarco', 86, 44), c('cucurella-1998', 'Cucurella', 86, 44), c('alphonso-davies-2000', 'Davies', 82, 35)],
    [c('joao-cancelo-1994', 'João Cancelo', 83, 7), c('david-raum-1998', 'Raum', 83, 22), c('theo-hernandez-1997', 'Hernández', 82, 17)],
  ],
  RB: [
    [c('achraf-hakimi-1998', 'Hakimi', 88, 70)],
    [c('jules-kounde-1998', 'Koundé', 85, 52), c('trent-alexander-arnold-1998', 'Alexander-Arnold', 84, 52), c('reece-james-1999', 'James', 84, 52)],
    [c('giovanni-di-lorenzo-1993', 'Di Lorenzo', 82, 7), c('marcos-llorente-1995', 'Marcos Llorente', 85, 17), c('daniel-munoz-1996', 'Muñoz', 82, 19)],
  ],
  GK: [
    [c('gianluigi-donnarumma-1999', 'Donnarumma', 89, 39), c('joan-garcia-2001', 'Joan García', 86, 39), c('gregor-kobel-1997', 'Kobel', 87, 35)],
    [c('thibaut-courtois-1992', 'Courtois', 90, 13), c('david-raya-1995', 'David Raya', 88, 26), c('mike-maignan-1995', 'Maignan', 87, 17)],
    [c('alisson-1992', 'Alisson', 87, 13), c('jan-oblak-1993', 'Oblak', 88, 13), c('emiliano-martinez-1992', 'Martínez', 85, 10), c('jordan-pickford-1994', 'Pickford', 85, 11)],
  ],
};
