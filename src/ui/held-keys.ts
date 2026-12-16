// Anti-répétition des touches des pads (audit P5). Le système renvoie des
// keydown en rafale tant qu'une touche est tenue ; un pad ne doit partir
// qu'une fois par appui. L'ensemble des touches tenues doit survivre aux
// rendus React : avant, il vivait dans un useEffect sans dépendances, donc
// recréé (vide) à chaque rendu — la répétition repartait après le premier
// rendu intermédiaire, et les listeners étaient réabonnés à chaque fois.

export class HeldKeys {
  private held = new Set<number>();

  /** Vrai si c'est un nouvel appui (à jouer), faux si la touche était déjà tenue. */
  press(index: number): boolean {
    if (this.held.has(index)) return false;
    this.held.add(index);
    return true;
  }

  /** Relâche une touche ; vrai si elle était tenue. */
  release(index: number): boolean {
    return this.held.delete(index);
  }

  isHeld(index: number): boolean {
    return this.held.has(index);
  }

  /**
   * Oublie toutes les touches tenues (perte de focus de la fenêtre : les
   * keyup correspondants ne viendront jamais). Retourne les indices relâchés,
   * pour couper leurs éventuelles répétitions en cours.
   */
  clear(): number[] {
    const released = [...this.held];
    this.held.clear();
    return released;
  }
}
