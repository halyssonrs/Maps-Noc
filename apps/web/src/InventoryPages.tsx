export function InventoryPages({ page, total, onPage }: { page: number; total: number; onPage: (index: number) => void }) {
  if (total <= 1) return null;
  return <div className="inv-pagination" aria-label="Paginação">
    <button type="button" className="inv-secondary" disabled={page === 0} onClick={() => onPage(page - 1)}>Anterior</button>
    <span>{page + 1} / {total}</span>
    <button type="button" className="inv-secondary" disabled={page + 1 === total} onClick={() => onPage(page + 1)}>Próxima</button>
  </div>;
}
