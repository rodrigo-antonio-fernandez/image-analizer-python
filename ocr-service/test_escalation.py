"""Pure-python unit tests for the OCR escalation decision (no deps).

Run with: python -m unittest test_escalation
"""

import unittest

from escalation import elegir_regiones, necesita_escalar


class TestNecesitaEscalar(unittest.TestCase):
    def test_escala_cuando_no_hay_regiones(self):
        self.assertTrue(necesita_escalar(0, 1))

    def test_escala_en_el_umbral(self):
        self.assertTrue(necesita_escalar(1, 1))

    def test_no_escala_por_encima_del_umbral(self):
        self.assertFalse(necesita_escalar(2, 1))
        self.assertFalse(necesita_escalar(7, 1))


class TestElegirRegiones(unittest.TestCase):
    def test_prefiere_la_pasada_con_mas_regiones(self):
        default = ["a"]
        agresivo = ["a", "b", "c"]
        self.assertIs(elegir_regiones(default, agresivo), agresivo)

    def test_se_queda_con_default_en_empate(self):
        default = ["a", "b"]
        agresivo = ["x", "y"]
        self.assertIs(elegir_regiones(default, agresivo), default)

    def test_default_cuando_agresivo_no_aporta(self):
        default = ["a", "b", "c"]
        agresivo = []
        self.assertIs(elegir_regiones(default, agresivo), default)


if __name__ == "__main__":
    unittest.main()
