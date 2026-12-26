// The card over the map: of an area or another thing, of a piece, of a link, and of what two areas share.

import type { ReactElement, ReactNode } from "react";

import type { MapDated, MapGeneralCard, MapLinked, MapPieceCard, MapRef, MapThingCard } from "../../../shared/graph-map.ts";
import { Button } from "../../core/Button.tsx";
import { CloseIcon } from "../../core/icons.tsx";
import { projectsText, stampText } from "../graph/graph-model.ts";
import { SessionLink, Signs } from "../graph/Small.tsx";
import { countText, dayText, numberText, typeText } from "../parts/format.ts";
import styles from "./GraphMap.module.css";
import { absentText, kindText, kindsText, relText, shareText } from "./map-words.ts";
import { Mark } from "./Mark.tsx";
import type { Card, LinkCard, TieCard } from "./useCard.ts";

export interface CardWays {
  now: Date;
  orphansShown: boolean;
  /** To another node: its card, and the map flies there. */
  onGo: (id: string) => void;
  onZoomIn: () => void;
  onHide: (id: string) => void;
  /** Shows it on the map again: the node, its kind, or all orphans. */
  onShow: (what: { id: string } | { kind: string } | "orphans") => void;
  /** To the node in the list. */
  onList: (id: string) => void;
  onClose: () => void;
}

/** Things linked to one that its card shows. */
const MOST_LINKS = 6;

function Row({ of: { id, name, kind }, onGo, children }: { of: Pick<MapRef, "id" | "name" | "kind">; onGo: CardWays["onGo"]; children: ReactNode }): ReactElement {
  return (
    <button type="button" className={styles.row} data-testid="map-card-row" data-id={id} onClick={() => onGo(id)}>
      <Mark kind={kind} />
      <span>{name}</span>
      <small>{children}</small>
    </button>
  );
}
const Dated = ({ pieces, now, onGo }: { pieces: readonly MapDated[] } & Pick<CardWays, "now" | "onGo">): ReactElement => (
  <>
    <h3>Newest</h3>
    {pieces.map(({ id, text, type, date }) => (
      <Row key={id} of={{ id, name: text, kind: null }} onGo={onGo}>
        {typeText(type)} · {dayText(date, now)}
      </Row>
    ))}
  </>
);
const Linked = ({ link, onGo }: { link: MapLinked; onGo: CardWays["onGo"] }): ReactElement => (
  <Row of={link} onGo={onGo}>
    <b>{relText(link.rel, link.out)}</b> · {link.kind === null ? typeText(link.type ?? "piece") : `${kindText(link.kind)}, ${countText(link.count, "piece")}`}
  </Row>
);

/** Zoom in and Hide, or, when it is not on the map, why and how to get it back. */
function Acts({ of: { id, kind, spot }, orphansShown, onZoomIn, onHide, onShow, onList }: { of: Pick<MapThingCard | MapPieceCard, "id" | "kind" | "spot"> } & CardWays): ReactElement {
  const absent = absentText(spot, kind, orphansShown);
  const toList = (
    <Button data-testid="map-to-list" title="Everything about it, in the list" onClick={() => onList(id)}>
      Open in the list
    </Button>
  );
  return (
    <>
      {absent !== null && (
        <p className={styles.absent} data-testid="map-absent">
          {absent}.
        </p>
      )}
      <div className={styles.acts}>
        {absent === null ? (
          <>
            <Button data-testid="map-zoom-in" onClick={onZoomIn}>
              Zoom in
            </Button>
            <Button data-testid="map-hide" title="The list and the search still have it" onClick={() => onHide(id)}>
              Hide
            </Button>
          </>
        ) : spot.hiddenBy === "kind" && kind !== null ? (
          <Button data-testid="map-show" onClick={() => onShow({ kind })}>
            Show {kindsText(kind).toLowerCase()}
          </Button>
        ) : spot.hiddenBy !== null ? (
          <Button data-testid="map-show" onClick={() => onShow({ id })}>
            Show on the map
          </Button>
        ) : (
          spot.orphan && (
            <Button data-testid="map-show" onClick={() => onShow("orphans")}>
              Show orphans
            </Button>
          )
        )}
        {toList}
      </div>
    </>
  );
}

function ThingBody({ card, ...ways }: { card: MapThingCard } & CardWays): ReactElement {
  const { name, note, isArea, linked, standing, share, newest, links, moreLinks } = card;
  const { now, onGo } = ways;
  const more = links.length - MOST_LINKS + moreLinks;
  return (
    <>
      <h2 className={styles.name}>{name}</h2>
      <p className={styles.sum} data-testid="map-card-sum">
        <b>{numberText(linked)}</b> {linked === 1 ? "piece" : "pieces"}
        {share >= 0.1 && `, ${shareText(share)} of all`}
        {isArea && standing < linked && `. ${numberText(standing)} stand here, the others in smaller areas`}.
      </p>
      {note !== null && <p className={styles.note}>{note}</p>}
      <Acts of={card} {...ways} />
      {newest.length > 0 && <Dated pieces={newest} now={now} onGo={onGo} />}
      {links.length > 0 && (
        <>
          <h3>Linked to</h3>
          {links.slice(0, MOST_LINKS).map((link) => (
            <Linked key={link.link} link={link} onGo={onGo} />
          ))}
          {more > 0 && <p className={styles.more}>and {numberText(more)} more</p>}
        </>
      )}
    </>
  );
}

const GeneralBody = ({ card: { standing, newest }, now, onGo, onZoomIn }: { card: MapGeneralCard } & CardWays): ReactElement => (
  <>
    <h2 className={styles.name}>General</h2>
    <p className={styles.sum} data-testid="map-card-sum">
      <b>{numberText(standing)}</b> {standing === 1 ? "piece that belongs" : "pieces that belong"} to no area.
    </p>
    <div className={styles.acts}>
      <Button data-testid="map-zoom-in" onClick={onZoomIn}>
        Zoom in
      </Button>
    </div>
    {newest.length > 0 && <Dated pieces={newest} now={now} onGo={onGo} />}
  </>
);

const Missing = ({ children }: { children: string }): ReactElement => <span className={styles.faint}>{children}</span>;

function PieceBody({ card, area, ...ways }: { card: MapPieceCard; area: { id: string | null; name: string } | null } & CardWays): ReactElement {
  const { piece, links } = card;
  const { now, onGo } = ways;
  const areaId = area?.id ?? null;
  return (
    <>
      <p className={styles.whole} data-testid="map-card-text">
        {piece.text}
      </p>
      {piece.quote !== null && <blockquote className={styles.quote}>“{piece.quote}”</blockquote>}
      <dl className={styles.facts}>
        <dt>Area</dt>
        <dd>
          {area === null ? (
            <Missing>None</Missing>
          ) : areaId === null ? (
            area.name
          ) : (
            <button type="button" className={styles.link} data-testid="map-card-area" onClick={() => onGo(areaId)}>
              {area.name}
            </button>
          )}
        </dd>
        <dt>Project</dt>
        <dd>{projectsText(piece.projects) ?? <Missing>No project</Missing>}</dd>
        <dt>Session</dt>
        <dd>{piece.session === null ? <Missing>Not known</Missing> : <SessionLink session={piece.session} results />}</dd>
        <dt>Date</dt>
        <dd>{piece.date === null ? <Missing>No date</Missing> : stampText(piece.date, now)}</dd>
      </dl>
      <Acts of={card} {...ways} />
      {links.length > 0 && (
        <>
          <h3>
            Links <span className={styles.faint}>{links.length}</span>
          </h3>
          {links.map((link) => (
            <Linked key={link.link} link={link} onGo={onGo} />
          ))}
        </>
      )}
    </>
  );
}

const refText = ({ kind, type }: MapRef): string => (kind === null ? typeText(type ?? "piece") : kindText(kind));
const LinkBody = ({ link: { rel, from, to, session, date, told, why, bothHold }, now, onGo }: { link: LinkCard } & CardWays): ReactElement => (
  <>
    <Row of={from} onGo={onGo}>
      {refText(from)}
    </Row>
    <p className={styles.rel} data-testid="map-link-words">
      {relText(rel)}
    </p>
    <Row of={to} onGo={onGo}>
      {refText(to)}
    </Row>
    {bothHold && <p className={styles.absent}>You said that both hold.</p>}
    {why !== null && <p className={styles.why}>{why}</p>}
    <dl className={styles.facts}>
      <dt>Session</dt>
      <dd>{session === null ? <Missing>Not known</Missing> : <SessionLink session={session} results />}</dd>
      <dt>Date</dt>
      <dd>{date === null ? <Missing>No date</Missing> : dayText(date, now)}</dd>
    </dl>
    {told !== null && (
      <Row of={told} onGo={onGo}>
        The piece that tells of it
      </Row>
    )}
  </>
);
const TieBody = ({ tie: { a, b, count, newest }, now, onGo }: { tie: TieCard } & CardWays): ReactElement => (
  <>
    {[a, b].map((end) => (
      <Row key={end.id} of={end} onGo={onGo}>
        {refText(end)}
      </Row>
    ))}
    <p className={styles.shared} data-testid="map-card-sum">
      <b>{numberText(count)}</b> {count === 1 ? "piece is" : "pieces are"} linked to both.
    </p>
    <Dated pieces={newest} now={now} onGo={onGo} />
  </>
);

/** `areas`: of the map, by index. */
export function CardPanel({ card, areas, ...ways }: { card: Card; areas: readonly { id: string | null; name: string }[] } & CardWays): ReactElement {
  const [top, body] = ((): [ReactNode, ReactElement] => {
    if (card.is === "link") return ["Link", <LinkBody key="link" link={card.link} {...ways} />];
    if (card.is === "tie") return ["Shared", <TieBody key="tie" tie={card.tie} {...ways} />];
    const { card: node } = card;
    switch (node.card) {
      case "general":
        return ["Area", <GeneralBody key="general" card={node} {...ways} />];
      case "piece":
        return [
          <>
            {typeText(node.piece.type)}
            <Signs piece={node.piece} />
          </>,
          <PieceBody key={node.id} card={node} area={node.spot.area === null ? null : (areas[node.spot.area] ?? null)} {...ways} />,
        ];
      case "thing":
        return [
          <>
            <Mark kind={node.kind} />
            {kindText(node.kind ?? "")}
          </>,
          <ThingBody key={node.id} card={node} {...ways} />,
        ];
    }
  })();
  return (
    <CardFrame top={top} onClose={ways.onClose} id={card.is === "card" && card.card.card !== "general" ? card.card.id : undefined}>
      {body}
    </CardFrame>
  );
}
export function CardFrame({ top, id, onClose, children }: { top: ReactNode; id?: string | undefined; onClose: () => void; children: ReactNode }): ReactElement {
  return (
    <aside className={styles.card} aria-label="What is chosen on the map" data-over data-testid="map-card" data-id={id}>
      <div className={styles.top}>
        {top}
        <button type="button" className={styles.close} aria-label="Close" title="Close (Esc)" data-testid="map-card-close" onClick={onClose}>
          <CloseIcon size={14} />
        </button>
      </div>
      <div className={styles.body}>{children}</div>
    </aside>
  );
}
